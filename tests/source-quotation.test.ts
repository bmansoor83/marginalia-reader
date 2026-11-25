import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceQuotation,sourceFinding} from '../src/lib/server/source-quotation';
import type {BookDetail,KnowledgeFinding} from '../src/lib/contracts';

const texts=['Mrs. Green promised a visit, but only if Ada agreed. She waited. She waited.',
 'An uncited passage between the excerpts.',
 'Ada did not agree. Mr. Green left without her.',
 'An unread consequence.'];
const book={paragraphs:texts.map((text,i)=>({position:i+1,text}))} as BookDetail;
const citations=[{position:3,quote:'Mr. Green left'},{position:1,quote:'She waited.'},{position:1,quote:'Mrs.'}];

test('source fallbacks preserve complete paragraphs in source order without filling gaps or duplicating overlaps',()=>{
 const original=structuredClone(citations),quoted=sourceQuotation(book,citations,3)!;
 assert.deepEqual(quoted.evidence,[{position:1,quote:texts[0]},{position:3,quote:texts[2]}]);
 assert.equal(quoted.text,`Paragraph 1: ${texts[0]}\n\nParagraph 3: ${texts[2]}`);
 assert.doesNotMatch(quoted.text,/uncited passage|unread consequence/);
 assert.match(quoted.text,/but only if Ada agreed/);
 assert.match(quoted.text,/did not agree/);
 assert.deepEqual(citations,original);
 assert.deepEqual(sourceQuotation(book,quoted.evidence,3),quoted,'repeat reads are stable');
 assert.equal(sourceQuotation(book,[{position:1,quote:'Mrs.'}],1)!.text,texts[0]);
});

test('invalid or later citations reject the whole fallback rather than silently dropping a qualifier',()=>{
 for(const invalid of [{position:4,quote:'An unread consequence.'},{position:0,quote:'Mrs.'},{position:1.5,quote:'Mrs.'},
  {position:9,quote:'Missing'},{position:1,quote:'Invented words'},{position:1,quote:'  '}]){
  assert.equal(sourceQuotation(book,[citations[1],invalid],3),null);
 }
 assert.equal(sourceQuotation(book,[],3),null);
 assert.equal(sourceQuotation(book,citations,2),null);
 assert.equal(sourceQuotation(book,citations,NaN),null);
});

test('facts and events share the source formatter without altering identities, decisions or release times',()=>{
 const fact={entityId:'a',name:'Ada',kind:'person' as const,role:'detail' as const,text:'Discarded draft',availableThrough:3,evidence:citations};
 const event={id:'event',fromId:'a',toId:'b',label:'Discarded label',text:'Discarded draft',availableThrough:3,evidence:citations};
 const finding:KnowledgeFinding={id:'finding',chapterId:'chapter',availableThrough:3,title:'Source check',verdict:'contradicted',decision:'pending',evidence:citations,proposal:{facts:[fact],events:[event]}};
 const before=structuredClone(finding),result=sourceFinding(book,finding)!;
 const quote=sourceQuotation(book,citations,3)!;
 assert.deepEqual(result.proposal.facts,[{...fact,...quote}]);
 assert.deepEqual(result.proposal.events,[{...event,...quote,label:'source passage'}]);
 assert.equal(result.verdict,'contradicted');assert.equal(result.decision,'pending');
 assert.equal(result.availableThrough,3);assert.equal(result.id,finding.id);
 assert.deepEqual(sourceFinding(book,result),result);
 assert.deepEqual(finding,before);
 assert.equal(sourceFinding(book,{...finding,availableThrough:2}),null);
 assert.equal(sourceFinding(book,{...finding,proposal:{facts:[{...fact,availableThrough:2}],events:[event]}}),null);
 assert.equal(sourceFinding(book,{...finding,proposal:{facts:[fact],events:[{...event,evidence:[{position:4,quote:texts[3]}]}]}}),null);
});
