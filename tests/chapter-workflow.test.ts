import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
process.env.EBOOK_DATA_DIR=mkdtempSync(path.join(tmpdir(),'chapter-workflow-'));
process.env.OPENAI_API_KEY='test-only';
let store:typeof import('../src/lib/server/storage'),graph:typeof import('../src/lib/server/chapter-graph'),workflow:typeof import('../src/lib/server/chapter-workflow'),corrections:typeof import('../src/lib/server/knowledge-corrections');
let projectKnowledge:typeof import('../src/lib/server/knowledge').projectKnowledge,projectGraphIdentities:typeof import('../src/lib/reader/graph-identities').projectGraphIdentities,graphEventKey:typeof import('../src/lib/reader/graph-context').graphEventKey;
import {DEFAULT_PREFERENCES} from '../src/lib/contracts';
before(async()=>{store=await import('../src/lib/server/storage');graph=await import('../src/lib/server/chapter-graph');workflow=await import('../src/lib/server/chapter-workflow');corrections=await import('../src/lib/server/knowledge-corrections');({projectKnowledge}=await import('../src/lib/server/knowledge'));({projectGraphIdentities}=await import('../src/lib/reader/graph-identities'));({graphEventKey}=await import('../src/lib/reader/graph-context'));});
after(()=>{store?.libraryDatabase.close();rmSync(process.env.EBOOK_DATA_DIR!,{recursive:true,force:true});});
import type {BookDetail} from '../src/lib/contracts';
const current={time:'current',aboutTime:null,mode:'narrated'};
function fixture(){const texts=['Ada offers a key to a visitor.','The visitor waits at the gate.','Bo is another visitor.','Ada thanks Bo.','The visitor takes the key from Ada.','The visitor is called Jo.','Bo asks Jo about yesterday.','Jo remembers giving Ada a map in childhood.'];const b:BookDetail={id:store.createBookId(),title:'Fresh',author:'Original',revision:1,createdAt:'',analysisThrough:0,isSample:false,paragraphCount:8,chapterCount:2,chapters:[{id:'c1',title:'Chapter 1',start:1,end:4,href:'one'},{id:'c2',title:'Chapter 2',start:5,end:8,href:'two'}],scenes:[],pages:[],epubUrl:'',preferences:DEFAULT_PREFERENCES,progress:{position:1,cutoff:8,zoom:'text'},paragraphs:texts.map((text,i)=>({id:'p'+(i+1),position:i+1,text,html:'',chapterId:i<4?'c1':'c2',sceneId:'',href:''}))};store.saveBook(b,new Uint8Array([1]));return b;}
const response=(result:unknown)=>new Response(JSON.stringify({model:'gpt-6.1-terra',usage:{input_tokens:100,output_tokens:10,input_tokens_details:{cached_tokens:0}},output_text:JSON.stringify(result)}));
test('whole chapter publication, exact verdict coverage, paid-stage checkpoints, source-first review, corrections and undo at every prefix',async()=>{
 const book=fixture(),originalFetch=globalThis.fetch;let bad=true,calls:string[]=[];
 globalThis.fetch=async(_url,init)=>{const body=JSON.parse(String(init!.body)),input=JSON.parse(body.input),name=body.text.format.name;calls.push(name);
  if(name==='graph_omissions')return response({events:[]});
  if(name==='chapter_registry')return response({facts:[{ref:'a',name:'Ada',kind:'person',role:'introduction',text:'Ada offers a key.',positions:[1],context:current},{ref:'v',name:'a visitor',kind:'person',role:'introduction',text:'A visitor waits.',positions:[2],context:current},{ref:'b',name:'Bo',kind:'person',role:'introduction',text:'Another visitor.',positions:[3],context:current}],events:input.events.map((_:unknown,index:number)=>({index,from:'a',to:'v',context:current}))});
  if(name==='chapter_source_review')return response({checks:bad?[{id:'f0',verdict:'supported'},{id:'f0',verdict:'supported'}]:input.items.map((i:{id:string})=>({id:i.id,verdict:i.id==='f2'?'unclear':'supported'}))});
  throw Error('Unexpected paid stage '+name);
 };
 try{
  assert.throws(()=>workflow.claimWorkflow(book,book.chapters[1]),/previous chapter/);
  await graph.runChapter(book,book.chapters[0],graph.claimChapter(book,book.chapters[0]).token!,async(_b,u,receipt)=>{receipt({usd:.01,input:1,output:1,cached:0,write30m:0,write12h:0});return u.start===1?[{actor:'Ada',recipient:'a visitor',label:'offers key to',text:'Ada offers a key to a visitor.',evidence:[{position:1,quote:book.paragraphs[0].text}]}]:[]});
  const claim=workflow.claimWorkflow(book,book.chapters[0]);await workflow.runWorkflow(book,book.chapters[0],claim.token!);
  assert.equal(workflow.workflowBuilds(book)[0].state,'failed');assert.equal(store.libraryDatabase.prepare('SELECT count(*) n FROM chapter_windows').get()!.n,0);
  // Existing legacy publication survives a failed upgrade. No half-prepared data is published.
  assert.ok(projectKnowledge(book,4).storyGraph?.nodes.length);
  bad=false;await workflow.runWorkflow(book,book.chapters[0],workflow.claimWorkflow(book,book.chapters[0]).token!);
  assert.equal(calls.filter(x=>x==='chapter_registry').length,1);assert.equal(calls.filter(x=>x==='graph_omissions').length,1);assert.equal(calls.filter(x=>x==='chapter_source_review').length,2);
  assert.equal(workflow.workflowBuilds(book)[0].state,'complete');const end=projectKnowledge(book,8),baseline=structuredClone(end);
  assert.equal(corrections.correctionView(book,3).findings.length,0);const pending=corrections.correctionView(book,4).findings.find(f=>f.verdict==='unclear')!;assert.ok(pending);assert.equal(pending.proposal.facts[0].text,book.paragraphs[2].text);
  let view=corrections.changeKnowledge(book,4,0,{kind:'decision',findingId:pending.id,accept:true});assert.ok(projectKnowledge(book,4).peoplePlaces!.cards.some(c=>c.name==='Bo'));assert.equal(corrections.correctionView(book,3).history.length,0);
  const ids=projectKnowledge(book,4).peoplePlaces!.cards,ada=ids.find(c=>c.name==='Ada')!.id,visitor=ids.find(c=>c.name==='a visitor')!.id,bo=ids.find(c=>c.name==='Bo')!.id;
  book.pages=[{id:'page',label:'1',start:1,end:8}];book.scenes=[{id:'scene',chapterId:'c1',start:1,end:8}];book.paragraphs.forEach(p=>p.sceneId='scene');store.saveBook(book,new Uint8Array([1]));
  const images=await import('../src/lib/server/illustrations');const startImage=images.startIllustration(book.id,'page',2,8,false);
  assert.ok(startImage.job&&startImage.brief&&startImage.revision);await images.runIllustration(book.id,startImage.revision,startImage.job,startImage.brief,async()=>({asset:new Uint8Array([1,2,3])}));
  const imageId=images.getIllustrations(book.id,'page',8).illustration!.id;
  view=corrections.changeKnowledge(book,6,view.version,{kind:'entity',entityId:visitor,name:'Jo',entityKind:'person'});const rename=view.history[0].id;
  assert.doesNotMatch(JSON.stringify(projectKnowledge(book,5).storyGraph),/Jo/);assert.match(JSON.stringify(projectKnowledge(book,6).storyGraph),/Jo/);
  assert.equal(images.getIllustrationAsset(book.id,imageId,8),null);assert.ok(images.getIllustrationAsset(book.id,imageId,5));
  view=corrections.changeKnowledge(book,6,view.version,undefined,rename);assert.deepEqual(projectKnowledge(book,6).storyGraph,baseline.storyGraph);assert.ok(images.getIllustrationAsset(book.id,imageId,8));
  assert.throws(()=>corrections.changeKnowledge(book,6,0,{kind:'entity',entityId:visitor,name:'Wrong'}),corrections.CorrectionConflict);
  view=corrections.changeKnowledge(book,7,view.version,{kind:'merge',entityId:bo,targetId:visitor});assert.equal(projectKnowledge(book,7).peoplePlaces!.cards.filter(c=>[bo,visitor].includes(c.id)).length,1);
  view=corrections.changeKnowledge(book,7,view.version,undefined,view.history[0].id);
  const event=projectKnowledge(book,8).storyGraph!.edges[0].history[0];
  view=corrections.changeKnowledge(book,8,view.version,{kind:'split',entityId:visitor,eventKey:graphEventKey(event),name:'A different visitor'});assert.ok(projectKnowledge(book,8).storyGraph!.nodes.some(c=>c.name==='A different visitor'));
  const full=projectKnowledge(book,8);
  for(let p=0;p<=8;p++)assert.deepEqual(projectGraphIdentities(full.graphReplay!,p).storyGraph,projectKnowledge(book,p).storyGraph??{nodes:[],edges:[]});
  view=corrections.changeKnowledge(book,8,view.version,undefined,view.history[0].id);assert.deepEqual(projectKnowledge(book,8).storyGraph,baseline.storyGraph);
  const key=graphEventKey(event);view=corrections.changeKnowledge(book,8,view.version,{kind:'event',eventKey:key,fromId:visitor,toId:ada,context:{time:'earlier',aboutTime:null,mode:'recollection'}});
  assert.equal(projectKnowledge(book,8).storyGraph!.edges[0].history[0].context!.time,'earlier');assert.equal(projectKnowledge(book,7).storyGraph!.edges[0].history[0].context!.time,'current');
  view=corrections.changeKnowledge(book,8,view.version,undefined,view.history[0].id);assert.deepEqual(projectKnowledge(book,8).storyGraph,baseline.storyGraph);
  assert.deepEqual(store.getBook(book.id)!.progress,book.progress);
  const fresh=fixture(),freshChapter=fresh.chapters[0],started=workflow.claimWorkflow(fresh,freshChapter);assert.ok(started.token);assert.equal(workflow.claimWorkflow(fresh,freshChapter).token,null);
  await graph.runChapter(fresh,freshChapter,graph.claimChapter(fresh,freshChapter).token!,async()=>[]);
  assert.equal(projectKnowledge(fresh,8).storyGraph,undefined);workflow.pauseWorkflow(fresh,freshChapter);assert.equal(workflow.workflowBuilds(fresh)[0].state,'paused');assert.throws(()=>workflow.claimWorkflow(fresh,freshChapter),/current request/);await workflow.runWorkflow(fresh,freshChapter,started.token!);
  await workflow.runWorkflow(fresh,freshChapter,workflow.claimWorkflow(fresh,freshChapter).token!);assert.equal(workflow.workflowBuilds(fresh)[0].state,'complete');
  assert.deepEqual(store.getBook(fresh.id)!.progress,fresh.progress);
  const dependency=await import('../src/lib/server/chapter-workflow-store');workflow.claimWorkflow(fresh,fresh.chapters[1]);
  const first=projectKnowledge(fresh,4).peoplePlaces!.cards[0];
  store.libraryDatabase.prepare('INSERT INTO chapter_windows VALUES(?,?,?,?,?)').run(fresh.id,1,'c2',8,JSON.stringify({basisKey:dependency.knowledgeKey(fresh,4),basisThrough:4,facts:[{...first.facts[0],role:'alias',name:'Later name',availableThrough:8}],events:[],findings:[]}));
  store.libraryDatabase.prepare("UPDATE chapter_workflows SET state='complete' WHERE book=? AND chapter='c2'").run(fresh.id);
  const amended=corrections.changeKnowledge(fresh,4,0,{kind:'entity',entityId:first.id,name:'Corrected name'});
  assert.equal(workflow.workflowBuilds(fresh).find(j=>j.chapterId==='c2')!.phase,'Needs recheck');assert.ok(!projectKnowledge(fresh,8).peoplePlaces!.cards.some(c=>c.name==='Later name'));
  corrections.changeKnowledge(fresh,4,amended.version,undefined,amended.history[0].id);assert.equal(workflow.workflowBuilds(fresh).find(j=>j.chapterId==='c2')!.state,'complete');assert.ok(projectKnowledge(fresh,8).peoplePlaces!.cards.some(c=>c.name==='Later name'));


 }finally{globalThis.fetch=originalFetch;}
});

test('a reviewed self-introduction can rename an existing card before its window ends without publishing the rest',async()=>{
 const b=fixture(), db=store.libraryDatabase;
 const texts=['The porter opened the gate for Iris.','The porter handed Iris a ticket.','Bram stood at the window.','Iris thanked the porter.','“My name is Orla,” the porter told Iris.','Iris shook Orla’s hand.'];
 b.paragraphs=b.paragraphs.slice(0,6).map((p,i)=>({...p,chapterId:'c1',text:texts[i]}));
 b.chapters=[{...b.chapters[0],end:6}];b.chapterCount=1;b.paragraphCount=6;b.progress.cutoff=6;store.saveBook(b,new Uint8Array([1]));
 workflow.claimWorkflow(b,b.chapters[0]);
 const quote=(position:number)=>[{position,quote:texts[position-1]}];
 const person=(entityId:string,name:string,position:number)=>({entityId,name,role:'introduction',kind:'person',text:name,evidence:quote(position),availableThrough:4});
 const first={basisThrough:0,basisKey:'',facts:[person('p','the porter',1),person('i','Iris',1),person('b','Bram',3)],events:[{id:'ticket',fromId:'p',toId:'i',label:'hands ticket to',text:texts[1],availableThrough:4,evidence:quote(2)}],findings:[]};
 const alias={...person('p','Orla',5),role:'alias',text:'Orla introduces herself before the handshake.',availableThrough:6};
 const second={basisThrough:4,basisKey:'',facts:[alias],events:[{id:'handshake',fromId:'i',toId:'p',label:'shakes hands with',text:texts[5],availableThrough:6,evidence:quote(6)}],findings:[]};
 const save=(end:number,w:unknown)=>db.prepare('INSERT OR REPLACE INTO chapter_windows VALUES(?,?,?,?,?)').run(b.id,b.revision,'c1',end,JSON.stringify(w));
 save(4,first);save(6,second);
 assert.doesNotMatch(JSON.stringify(projectKnowledge(b,5)),/Orla/,'nothing publishes mid-build');
 db.prepare("UPDATE chapter_workflows SET state='complete' WHERE book=?").run(b.id);
 const full=projectKnowledge(b,6);
 for(const cutoff of [4,5,6,5,4]){
  const snap=projectKnowledge(b,cutoff),replay=projectGraphIdentities(full.graphReplay!,cutoff);
  assert.deepEqual(replay.storyGraph,snap.storyGraph);assert.deepEqual(replay.peoplePlaces,snap.peoplePlaces);
  const people=snap.peoplePlaces!.cards;assert.equal(people.length,3);assert.equal(people.find(p=>p.id==='p')?.name,cutoff===4?'the porter':'Orla');
  assert.equal(people.find(p=>p.id==='b')?.name,'Bram');assert.equal(snap.storyGraph!.nodes.find(n=>n.id==='p')?.name,cutoff===4?'the porter':'Orla');
  assert.deepEqual(snap.storyGraph!.edges.flatMap(e=>e.history.map(h=>h.id)),cutoff===6?['ticket','handshake']:['ticket']);
  if(cutoff===4)assert.doesNotMatch(JSON.stringify(snap),/Orla/);
  if(cutoff===5){assert.doesNotMatch(JSON.stringify(snap),/handshake|shook|shakes hands/);assert.deepEqual(people.find(p=>p.id==='p')!.facts.at(-1)!.evidence,quote(5));}
 }
 // A later qualifying citation or another possible speaker must keep the batch boundary.
 save(6,{...second,facts:[{...alias,evidence:[...quote(5),...quote(6)]}]});
 assert.doesNotMatch(JSON.stringify(projectKnowledge(b,5)),/Orla/);
 save(6,second);save(4,{...first,facts:[...first.facts,person('other','a porter',2)]});
 assert.doesNotMatch(JSON.stringify(projectKnowledge(b,5)),/Orla/);
});

test('registry and review receive prior identity source; absent support cannot publish a reused participant',async()=>{
 const book=fixture(),db=store.libraryDatabase,originalFetch=globalThis.fetch;
 const texts=['A cabinet bears a carving of a captain.','The Captain wears a long cloak in the carving.','Ada looks at the cabinet.','The room is quiet.','A living Captain visits Ada.','The Captain gives Ada a letter.','Ada thanks him.','He leaves.'];
 book.paragraphs=book.paragraphs.map((p,i)=>({...p,text:texts[i]}));store.saveBook(book,new Uint8Array([1]));
 workflow.claimWorkflow(book,book.chapters[0]);
 const f=(entityId:string,name:string,position:number,quote=texts[position-1])=>({entityId,name,kind:'person',role:'introduction',text:quote,availableThrough:4,evidence:[{position,quote}]});
 db.prepare('INSERT INTO chapter_windows VALUES(?,?,?,?,?)').run(book.id,1,'c1',4,JSON.stringify({basisThrough:0,basisKey:'',facts:[f('portrait','the Captain',2),f('ada','Ada',3),f('unsupported','An old record',3,'Not in source')],events:[],findings:[]}));
 db.prepare("UPDATE chapter_workflows SET state='complete' WHERE book=? AND chapter='c1'").run(book.id);
 await graph.runChapter(book,book.chapters[1],graph.claimChapter(book,book.chapters[1]).token!,async(_b,u)=>u.start===6?[{actor:'Captain',recipient:'Ada',label:'gives letter to',text:texts[5],evidence:[{position:6,quote:texts[5]}]}]:[]);
 const second=workflow.claimWorkflow(book,book.chapters[1]);
 // Old partial-run checkpoints must not bypass the new context-bearing stages.
 for(const step of ['8:registry','8:review'])db.prepare('INSERT INTO chapter_workflow_steps VALUES(?,?,?,?,?)').run(book.id,1,'c2','0:'+step,JSON.stringify({old:true}));
 let registrySeen=false,reviewSeen=false;
 globalThis.fetch=async(_url,init)=>{
  const body=JSON.parse(String(init!.body)),input=JSON.parse(body.input),name=body.text.format.name;
  if(name==='graph_omissions')return response({events:[]});
  if(name==='chapter_registry'){
   registrySeen=true;
   assert.match(body.instructions,/carved, painted, quoted/);
   assert.equal(input.known.find((c:{id:string})=>c.id==='portrait').identityContext.introduction.precedingSource[0].quote,texts[0]);
   assert.ok(JSON.stringify(input).length<=60_000);
   return response({facts:[{ref:'living',name:'the Captain',kind:'person',role:'introduction',text:texts[4],positions:[5],context:current},
    {ref:'unsupported',name:'An old record',kind:'person',role:'detail',text:texts[6],positions:[7],context:current}],events:input.events.map((_:unknown,index:number)=>({index,from:'living',to:'ada',context:current}))});
  }
  if(name==='chapter_source_review'){
   reviewSeen=true;assert.match(body.instructions,/carved, painted, quoted/);
   assert.equal(input.known.find((c:{id:string})=>c.id==='ada').identityContext.introduction.evidence[0].quote,texts[2]);
   assert.equal(input.known.find((c:{id:string})=>c.id==='unsupported').identityContext,null);
   assert.ok(JSON.stringify(input).length<=60_000);
   return response({checks:input.items.map((i:{id:string})=>({id:i.id,verdict:'supported'}))});
  }
  throw Error('Unexpected stage '+name);
 };
 try{
  await workflow.runWorkflow(book,book.chapters[1],second.token!);
  const build=workflow.workflowBuilds(book).find(c=>c.chapterId==='c2')!;
  assert.equal(build.state,'complete',build.message??'chapter preparation failed');
  assert.ok(registrySeen&&reviewSeen);
  const snapshot=projectKnowledge(book,8),captains=snapshot.peoplePlaces!.cards.filter(c=>c.name==='the Captain');
  assert.equal(captains.length,2);
  const living=captains.find(c=>c.id!=='portrait')!;assert.equal(living.facts[0].evidence[0].position,5);
  assert.ok(snapshot.storyGraph!.nodes.some(c=>c.id===living.id));
  const view=corrections.correctionView(book,8);
  assert.ok(view.findings.some(f=>f.proposal.facts.some(p=>p.entityId==='unsupported')&&f.verdict==='unclear'),'missing prior identity evidence overrides a favorable model verdict');
  assert.ok(!snapshot.peoplePlaces!.cards.find(c=>c.id==='unsupported')!.facts.some(f=>f.availableThrough===8));
 }finally{globalThis.fetch=originalFetch;}
});

test('new preparation stores complete source fallback paragraphs without changing published supported wording',async()=>{
 const book=fixture(),originalFetch=globalThis.fetch;
 const source='Mrs. Ada offers a key to a visitor, but only if the gate is locked. The visitor declines.';
 book.paragraphs[0].text=source;store.saveBook(book,new Uint8Array([1]));
 const evidence=[{position:1,quote:'The visitor declines.'},{position:1,quote:'Ada offers a key to a visitor'},{position:1,quote:'Mrs.'}];
 globalThis.fetch=async(_url,init)=>{
  const body=JSON.parse(String(init!.body)),input=JSON.parse(body.input),name=body.text.format.name;
  if(name==='graph_omissions')return response({events:[]});
  if(name==='chapter_registry')return response({facts:[
   {ref:'a',name:'Ada',kind:'person',role:'introduction',text:'Ada makes a conditional offer.',positions:[1],context:current},
   {ref:'v',name:'a visitor',kind:'person',role:'introduction',text:'A visitor declines.',positions:[1],context:current}],
   events:input.events.map((_:unknown,index:number)=>({index,from:'a',to:'v',context:current}))});
  if(name==='chapter_source_review')return response({checks:input.items.map((i:{id:string})=>({id:i.id,verdict:i.id.startsWith('e')?'contradicted':'supported'}))});
  throw Error('Unexpected stage '+name);
 };
 try{
  await graph.runChapter(book,book.chapters[0],graph.claimChapter(book,book.chapters[0]).token!,async(_b,u)=>u.start===1?[{actor:'Ada',recipient:'a visitor',label:'gives key to',text:'Rejected generated wording.',evidence}]:[]);
  const claim=workflow.claimWorkflow(book,book.chapters[0]);await workflow.runWorkflow(book,book.chapters[0],claim.token!);
  const build=workflow.workflowBuilds(book)[0];assert.equal(build.state,'complete',build.message??'preparation failed');
  const window=JSON.parse(String(store.libraryDatabase.prepare('SELECT data FROM chapter_windows WHERE book=?').get(book.id)!.data));
  const pending=window.findings.find((f:{verdict:string})=>f.verdict==='contradicted');
  assert.equal(pending.proposal.events[0].text,source);
  assert.deepEqual(pending.evidence,[{position:1,quote:source}]);
  assert.equal(pending.availableThrough,4);assert.equal(pending.proposal.events[0].availableThrough,4);
  assert.equal(window.events.length,0,'the formatter does not promote a rejected event');
  assert.equal(window.facts[0].text,'Ada makes a conditional offer.','supported publication remains separate from its quotation-only review proposal');
  assert.equal(corrections.correctionView(book,3).findings.length,0,'early source does not advance the review release boundary');
  const view=corrections.changeKnowledge(book,4,0,{kind:'decision',findingId:pending.id,accept:true});
  assert.equal(projectKnowledge(book,4).storyGraph!.edges.flatMap(e=>e.history).find(e=>e.id===pending.proposal.events[0].id)!.text,source);
  corrections.changeKnowledge(book,4,view.version,undefined,view.history[0].id);
  assert.ok(!projectKnowledge(book,4).storyGraph!.edges.flatMap(e=>e.history).some(e=>e.id===pending.proposal.events[0].id));
 }finally{globalThis.fetch=originalFetch;}
});
