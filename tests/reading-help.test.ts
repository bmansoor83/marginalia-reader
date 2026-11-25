import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createSampleEpub,sampleClaims,sampleSummaries} from '../src/lib/server/sample';
import {importEpub} from '../src/lib/server/epub';
import type {ReadingHelpRequest} from '../src/lib/contracts';

const dir = mkdtempSync(path.join(tmpdir(),'reading-help-'));
process.env.EBOOK_DATA_DIR = dir;
let service:typeof import('../src/lib/server/reading-help'), db:typeof import('../src/lib/server/storage');
before(async()=>{service=await import('../src/lib/server/reading-help');db=await import('../src/lib/server/storage');});
after(()=>{db.libraryDatabase.close();rmSync(dir,{recursive:true,force:true});});
async function fixture(){
  const {book,sanitizedEpub}=await importEpub(await createSampleEpub());
  book.progress={position:4,cutoff:7,zoom:'text'};
  db.saveBook(book,sanitizedEpub);
  db.saveAnalysis(book.id,{claims:sampleClaims,summaries:sampleSummaries,analysisThrough:16,revision:0});
  return book;
}
const request:ReadingHelpRequest={action:'explain',cutoff:7,position:4,revision:0,knowledgeVersion:0,selection:{start:1,end:14}};

test('resolves offsets server-side and sends only the earlier prefix, even with a later read mark',async()=>{
  const book=await fixture();
  const answer=await service.readingHelp(book.id,request,undefined,async input=>{
    assert.equal(input.selection,'You came back');
    assert.deepEqual(input.passages.map(p=>p.position),[1,2,3,4]);
    assert.doesNotMatch(JSON.stringify(input),/Elin|envelope|lighthouse/);
    return {outcome:'clarification',text:'Ivo recognizes Mara, but the words do not establish his motive.',evidence:[{position:3,quote:'recognized her'}]};
  });
  assert.equal(answer.selection,'You came back');assert.equal(answer.evidence[0].position,3);
  assert.deepEqual(db.getBook(book.id)?.progress,book.progress);
});
test('unread selections, stale revisions and a false cutoff never reach the provider',async()=>{
  const {id}=await fixture();let calls=0;
  for(const patch of [{position:8},{cutoff:99},{cutoff:2},{revision:1},{knowledgeVersion:1},{selection:{start:3,end:999}}]){
    await assert.rejects(service.readingHelp(id,{...request,...patch},undefined,async()=>{calls++;throw Error('unexpected');}),service.HelpError);
  }
  assert.equal(calls,0);
  assert.equal(service.helpRequest.safeParse({...request,selectedText:'untrusted words'}).success,false);
});
test('drops a generated answer if the saved mark moves during the call; ungrounded citations fail closed',async()=>{
  const {id}=await fixture();
  const invented={outcome:'clarification' as const,text:'Unverified answer',evidence:[{position:4,quote:'not in this passage'}]};
  const invalid=await service.readingHelp(id,request,undefined,async()=>invented);
  assert.deepEqual(invalid.evidence,[]);assert.doesNotMatch(invalid.text,/Unverified/);
  await assert.rejects(service.readingHelp(id,request,undefined,async()=>{
    db.updateReader(id,{progress:{cutoff:2}});
    return {outcome:'clarification',text:'Old result',evidence:[{position:3,quote:'recognized her'}]};
  }),service.HelpError);
});
test('overlapping requests and later visits reuse a grounded answer while the read mark still applies',async()=>{
  const {id}=await fixture(); let calls=0, finish!:()=>void;
  const gate=new Promise<void>(r=>finish=r);
  const explain=async()=>{calls++;await gate;return {outcome:'clarification' as const,text:'Ivo is speaking to Mara.',evidence:[{position:3,quote:'recognized her'}]};};
  const first=service.readingHelp(id,request,undefined,explain);
  const again=service.readingHelp(id,{...request,cutoff:4},undefined,explain);
  finish();const answer=await first;assert.deepEqual(await again,answer);
  assert.deepEqual(await service.readingHelp(id,request,undefined,explain),answer);
  assert.equal(calls,1);
  db.updateReader(id,{progress:{cutoff:3}});
  await assert.rejects(service.readingHelp(id,{...request,cutoff:3},undefined,explain),service.HelpError);
  assert.equal(calls,1);
});
test('one reader closing help does not cancel a shared generation for a second reader',async()=>{
  const {id}=await fixture();
  const closing=new AbortController();let finish!:()=>void,calls=0;
  const gate=new Promise<void>(r=>finish=r);
  const explain=async(_:unknown,shared?:AbortSignal)=>{
    calls++;await gate;shared?.throwIfAborted();
    return {outcome:'clarification' as const,text:'Ivo speaks.',evidence:[{position:4,quote:'he said'}]};
  };
  const first=service.readingHelp(id,request,closing.signal,explain);
  const second=service.readingHelp(id,request,undefined,explain);
  closing.abort();await assert.rejects(first,{name:'AbortError'});
  finish();assert.equal((await second).text,'Ivo speaks.');assert.equal(calls,1);
});
test('changing the selected span or eligible context regenerates; deleting the book removes cached prose',async()=>{
  const {id}=await fixture();let calls=0;
  const explain=async()=>{calls++;return {outcome:'clarification' as const,text:'Ivo speaks.',evidence:[{position:4,quote:'he said'}]};};
  await service.readingHelp(id,request,undefined,explain);
  await service.readingHelp(id,{...request,selection:{start:3,end:14}},undefined,explain);
  db.saveAnalysis(id,{claims:[],summaries:[],analysisThrough:16,revision:0});
  await service.readingHelp(id,request,undefined,explain);
  assert.equal(calls,3);
  const rows=()=>db.libraryDatabase.prepare('SELECT COUNT(*) AS n FROM reading_help_cache WHERE book=?').get(id)?.n;
  assert.equal(rows(),3);db.deleteBook(id);assert.equal(rows(),0);
});
test('an ungrounded answer is not cached; genuine insufficient context is reused',async()=>{
  const {id}=await fixture();let calls=0;
  const ask=()=>service.readingHelp(id,request,undefined,async()=>{
    if(++calls===1)return {outcome:'clarification',text:'Invented',evidence:[{position:4,quote:'absent'}]};
    return {outcome:'insufficient_context',text:'',evidence:[]};
  });
  for(let i=0;i<3;i++)assert.deepEqual((await ask()).evidence,[]);
  assert.equal(calls,2);
});
test('scene recap uses the existing prefix summary; lead-in stops before the target or at the earlier cutoff',async()=>{
  const {id}=await fixture();
  for(const [action,cutoff,end] of [['recap',7,4],['lead',7,3],['lead',2,2],['recap',2,2]] as const){
    const answer=await service.readingHelp(id,{...request,selection:undefined,action,cutoff});
    assert.ok(answer.evidence.length&&answer.evidence.every(e=>e.position<=end));
    if(action==='recap')assert.equal(answer.text,sampleSummaries.find(s=>s.level==='scene'&&s.end===end)?.text);
    assert.doesNotMatch(JSON.stringify(answer),/Elin|envelope/);
  }
});
