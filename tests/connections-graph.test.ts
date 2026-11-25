import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ConnectionsGraph} from '../src/components/connections-graph';
import type {BookDetail,ConnectionEvent,StoryGraph} from '../src/lib/contracts';
const event=(position:number,label:string,fromId='a',toId='b'):ConnectionEvent=>({fromId,toId,label,text:`Relationship at ${position}.`,availableThrough:position,evidence:[{position,quote:`Exact paragraph ${position}.`}]});
const graph:StoryGraph={nodes:[{id:'a',name:'First person',kind:'person'},{id:'b',name:'Second person',kind:'person'}],edges:[{id:'ab',a:'a',b:'b',history:[event(2,'first meet'),event(5,'travels with','b','a')]}]};
const chapters=[{id:'c1',title:'Hidden future label',start:1,end:20},{id:'c2',title:'Another hidden label',start:21,end:40}] as BookDetail['chapters'];
function render(data:StoryGraph|null|undefined,point=5,selection='ab',preview=false,paragraphCount=20,readThrough=paragraphCount){return renderToStaticMarkup(createElement(ConnectionsGraph,{graph:data,point,paragraphCount,readThrough,cards:[],chapters,selection,preview,onSelect:()=>{},onPointChange:()=>{},onEvidence:()=>{}}))}
test('an actual network renders accessible directed links, node controls, history and source buttons',()=>{
 const html=render(graph);
 assert.match(html,/<svg[^>]+viewBox="0 0 840 540"/);
 assert.match(html,/data-graph-node="a"/);
 assert.match(html,/data-graph-edge="ab"/);
 assert.match(html,/Second person → First person: travels with/);
 assert.match(html,/role="button" tabindex="0"/);
 assert.match(html,/data-graph-detail="ab"/);
 assert.match(html,/data-graph-evidence="5"/);
 assert.match(html,/>Latest<\/strong><span>Paragraph 5/);
 assert.match(html,/data-graph-list-edge="ab"/);
 assert.ok(html.indexOf('Relationship at 5.')<html.indexOf('Relationship at 2.'));
});
test('a rewind removes later relationship text and direction; null graphs hide all previous content',()=>{
 const rewound=render(graph,3);
 assert.match(rewound,/first meet/);
 assert.doesNotMatch(rewound,/travels with|Relationship at 5|Exact paragraph 5/);
 for(const missing of [null,undefined]){
  const html=render(missing);
  assert.match(html,/Loading connections/);
  assert.doesNotMatch(html,/First person|Second person|data-graph-detail|Relationship at/);
 }
});
test('timeline uses numeric bounded chapter stops without names or future relationship ticks',()=>{
 const html=render(graph,5,'',true,20,15);
 assert.match(html,/class="connection-locked"/);
 assert.match(html,/aria-label="Replay end"/);
 assert.match(html,/max="15"/);
 assert.match(html,/aria-label="Chapter ends"/);
 assert.match(html,/Chapter 1 end, paragraph 20/);
 assert.match(html,/Ch\. 1/);
 assert.match(html,/aria-label="Previous paragraph"/);
 assert.match(html,/aria-label="Next paragraph"/);
 assert.doesNotMatch(html,/Hidden future label|Another hidden label|Chapter 2 end|Go to paragraph 5/);
 assert.match(render(graph,5,'',false),/Marked through 20/);
});
test('the replay button describes its actual state, including the inclusive read mark, loading and the start of the book',async()=>{
 const {parseHTML}=await import('linkedom');
 const cases=[
  [render(graph,9,'',true,20,10),false,'To 9',false],
  [render(graph,10,'',true,20,10),false,'To 10',false],
  [render(graph,11,'',true,20,10),true,'Loading connections for paragraph 10',false],
  [render(undefined,9,'',true,20,10),true,'Loading connections for paragraph 9',false],
  [render(graph,0,'',true,20,10),true,'before the first paragraph',true],
  [render(graph,0,'',true,20,0),true,'No pages reached yet',false],
 ] as const;
 for(const [html,disabled,message,jump] of cases){
  const {document}=parseHTML(html),button=document.querySelector('.replay-button')!;
  assert.equal(button.hasAttribute('disabled'),disabled);
  assert.ok(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent?.includes(message));
  assert.equal(document.querySelector('.replay-hint button')?.textContent??null,jump?'Go to paragraph 10':null);
 }
});
test('unread rail and chapters are inert in both graph views and a stale later snapshot cannot supply names',async()=>{
 const {parseHTML}=await import('linkedom');
 for(const preview of [false,true]){
  const doc=(point:number,cap:number)=>parseHTML(render(graph,point,'ab',preview,40,cap)).document;
  const d=doc(20,20);
  assert.equal(d.querySelector('[aria-label="Replay end"]')!.getAttribute('max'),'20');
  assert.equal(d.querySelector('.connection-locked')!.getAttribute('style'),'left:50%');
  assert.equal(d.querySelectorAll('.connection-markers button:disabled').length,1);
  assert.ok(d.querySelector('button[aria-label="Next paragraph"]')!.hasAttribute('disabled'));
  assert.ok(!d.querySelector('.replay-button')!.hasAttribute('disabled'));
  assert.equal(doc(25,20).querySelectorAll('[data-graph-node],[data-graph-detail]').length,0);
  assert.ok(doc(0,0).querySelector('input[type=range]')!.hasAttribute('disabled'));
  assert.equal(doc(40,40).querySelector('.connection-locked'),null);
 }
});
test('high degree neighborhoods page connections and restore a selected link on its own page',()=>{
 const nodes=[{id:'a',name:'Center person',kind:'person' as const},...Array.from({length:12},(_,i)=>({id:`n${i}`,name:`Neighbor ${i}`,kind:'person' as const}))];
 const edges=nodes.slice(1).map(node=>({id:`a-${node.id}`,a:'a',b:node.id,history:[event(1,'knows','a',node.id)]}));
 const html=render({nodes,edges},5,'a-n10');
 assert.match(html,/9–12 of 12/);
 assert.match(html,/data-graph-node="n10"/);
 assert.match(html,/data-graph-detail="a-n10"/);
 assert.doesNotMatch(html,/data-graph-node="n0"/);
 assert.match(html,/aria-label="Previous connections"/);
});
test('equally connected people retain the source insertion order for the default center',()=>{
 assert.match(render(graph,5,''),/aria-label="Connections around First person"/);
 const reversed={...graph,nodes:[...graph.nodes].reverse()};
 assert.match(render(reversed,5,''),/aria-label="Connections around Second person"/);
 assert.doesNotMatch(render(graph),/Every link has a story|Follow a connection to see/);
});
test('paragraph stepping stops at timeline boundaries',()=>{
 assert.match(render(graph,0,''),/aria-label="Previous paragraph" disabled=""/);
 assert.doesNotMatch(render(graph,0,''),/aria-label="Next paragraph" disabled/);
 assert.match(render(graph,20,''),/aria-label="Next paragraph" disabled=""/);
 assert.doesNotMatch(render(graph,20,''),/aria-label="Previous paragraph" disabled/);
});
test('dense wrapped connection labels fit between every node card and preserve full accessible names',async()=>{
 const {parseHTML}=await import('linkedom');
 const nodes=[{id:'a',name:'Center person',kind:'person' as const},...Array.from({length:8},(_,i)=>({id:`n${i}`,name:`Neighbor ${i}`,kind:'person' as const}))];
 const label='gardens companionably with';
 const edges=nodes.slice(1).map(node=>({id:`a-${node.id}`,a:'a',b:node.id,history:[event(1,label,'a',node.id)]}));
 const html=render({nodes,edges},5,'a-n0');
 const {document}=parseHTML(html);
 const rectangles=[...document.querySelectorAll('[data-graph-node]')].map(node=>{
  const [x,y]=node.getAttribute('transform')!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  return {left:x-86,right:x+86,top:y-36,bottom:y+36};
 });
 for(const labelBox of document.querySelectorAll('.connection-label-bg')){
  const x=Number(labelBox.getAttribute('x')),y=Number(labelBox.getAttribute('y'));
  const width=Number(labelBox.getAttribute('width')),height=Number(labelBox.getAttribute('height'));
  for(const node of rectangles)assert.ok(x+width<=node.left||x>=node.right||y+height<=node.top||y>=node.bottom,'a relationship label must not overlap a node card');
 }
 const first=document.querySelector('[data-graph-edge="a-n0"]')!;
 assert.equal(first.querySelectorAll('tspan').length,3);
 assert.match(first.getAttribute('aria-label')!,/gardens companionably with/);
 assert.match(document.querySelector('[data-graph-detail="a-n0"]')!.textContent!,/gardens companionably with/);
});
test('people appear before places and objects while retaining category insertion order',()=>{
 const nodes:StoryGraph['nodes']=[{id:'a',name:'Center person',kind:'person'},...Array.from({length:9},(_,i)=>({id:`object${i}`,name:`Object ${i}`,kind:'object' as const})),{id:'p1',name:'First character',kind:'person'},{id:'p2',name:'Second character',kind:'person'}];
 const edges=nodes.slice(1).map(node=>({id:`a-${node.id}`,a:'a',b:node.id,history:[event(1,'knows','a',node.id)]}));
 const html=render({nodes,edges},5,'');
 assert.ok(html.indexOf('data-graph-node="p1"')<html.indexOf('data-graph-node="p2"'));
 assert.ok(html.indexOf('data-graph-node="p2"')<html.indexOf('data-graph-node="object0"'));
 assert.doesNotMatch(html,/data-graph-node="object8"/);
});
test('groups have a distinct node kind and past-event context is qualified only after disclosure',()=>{
 const earlier={...event(5,'remembers'),context:{time:'earlier' as const,aboutTime:null,mode:'recollection' as const}};
 const data:StoryGraph={nodes:[{id:'a',name:'Teacher',kind:'person'},{id:'b',name:'Foundling children',kind:'group'}],edges:[{id:'ab',a:'a',b:'b',history:[earlier]}]};
 const html=render(data,5);
 assert.match(html,/data-kind="group"/);assert.match(html,/Center connections on Foundling children, group/);
 assert.match(html,/Recalled past event/);assert.match(html,/data-story-time="earlier"/);
 assert.doesNotMatch(render(data,4),/Recalled past event|Exact paragraph 5/);
});
