import {test} from 'node:test';import assert from 'node:assert/strict';
import {projectGraphIdentities,type GraphReplaySource} from '../src/lib/reader/graph-identities';
import type {PeoplePlaceFact,ConnectionEvent} from '../src/lib/contracts';
const f=(id:string,name:string,p:number,role:PeoplePlaceFact['role']='introduction'):PeoplePlaceFact=>({entityId:id,name,kind:'person',role,text:name,availableThrough:p,evidence:[{position:p,quote:name}]});
const e=(a:string,b:string,p:number):ConnectionEvent=>({fromId:a,toId:b,availableThrough:p,label:'speaks to',text:a+' speaks to '+b,evidence:[{position:p,quote:'source'}]});
test('explicit aliases and title variants join at their reveal; rewind recovers the earlier distinct graph',()=>{
 const source:GraphReplaySource={identityFrom:1,facts:[f('p','A visitor',1),f('q','Bo',1),f('terra:the captain','the Captain',2),f('p','Captain',3,'alias'),f('p','Mara',5,'alias')],events:[e('terra:the captain','q',2),e('p','q',4)]};
 const before=projectGraphIdentities(source,2).storyGraph;
 assert.deepEqual(before.nodes.map(n=>n.name),['Bo','the Captain']);
 const after=projectGraphIdentities(source,5).storyGraph;
 assert.equal(after.nodes.length,2);assert.ok(after.nodes.some(n=>n.name==='Mara'));assert.equal(after.edges[0].history.length,2);
 assert.deepEqual(projectGraphIdentities(source,2).storyGraph,before);
 const prefix={...source,facts:source.facts.filter(f=>f.availableThrough<=2),events:source.events.filter(e=>e.availableThrough<=2)};
 assert.deepEqual(projectGraphIdentities(prefix,2).storyGraph,before);
});
test('an address title can vary; two established people with the same name remain distinct',()=>{
 const source:GraphReplaySource={identityFrom:1,facts:[f('p','Brother Tavi',1),f('terra:tavi','Tavi',2),f('q','Bo',1)],events:[e('terra:tavi','q',2)]};
 assert.equal(projectGraphIdentities(source,2).storyGraph.nodes.length,2);assert.ok(projectGraphIdentities(source,2).storyGraph.nodes.some(n=>n.id==='p'));
 const ambiguous={...source,facts:[...source.facts,f('other','Tavi',1)]};
 assert.ok(projectGraphIdentities(ambiguous,2).storyGraph.nodes.some(n=>n.id==='terra:tavi'));
});
test('generic descriptions are not inferred to be another named participant',()=>{
 const source:GraphReplaySource={identityFrom:1,facts:[f('p','Mara',1),f('terra:woman','the woman',1),f('q','Bo',1)],events:[e('p','q',2),e('terra:woman','q',2)]};
 assert.equal(projectGraphIdentities(source,2).storyGraph.nodes.length,3);
});
test('events involving a not-yet-revealed name never enter an earlier projection',()=>{
 const source:GraphReplaySource={identityFrom:1,facts:[f('p','Visitor',1),f('q','Bo',1),f('p','Secret',8,'alias')],events:[e('p','q',2),e('p','q',8)]};
 assert.ok(!JSON.stringify(projectGraphIdentities(source,7)).includes('Secret'));
 assert.equal(projectGraphIdentities(source,7).storyGraph.edges[0].history.length,1);
});
test('a distinctive description merges only when its explicit identity assertion is learned',()=>{
 const source:GraphReplaySource={identityFrom:1,facts:[f('p','Captain',1),f('terra:contractor','the contractor',1),f('q','Bo',1)],events:[e('terra:contractor','q',2),e('p','q',3)],identities:[{fromId:'terra:contractor',toId:'p',availableThrough:4,sourceThrough:4,evidence:[{position:4,quote:'The contractor is Captain.'}]}]};
 const before=projectGraphIdentities(source,3).storyGraph;assert.equal(before.nodes.length,3);
 assert.equal(projectGraphIdentities(source,4).storyGraph.nodes.length,2);
 assert.deepEqual(projectGraphIdentities(source,3).storyGraph,before);
 const unsafe={...source,identities:[{...source.identities![0],sourceThrough:6}]};
 assert.equal(projectGraphIdentities(unsafe,4).storyGraph.nodes.length,3);
});
