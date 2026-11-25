import test from 'node:test';
import assert from 'node:assert/strict';
import type {Chapter,ConnectionEvent,PeoplePlaceFact} from '../src/lib/contracts';
import {replayStops} from '../src/lib/reader/connection-replay';
import {projectPeoplePlaces,projectStoryGraph} from '../src/lib/reader/story-projection';

const fact=(entityId:string,name:string,p:number,role:PeoplePlaceFact['role']='introduction'):PeoplePlaceFact=>({
  entityId,name,role,kind:'person',text:name,availableThrough:p,evidence:[{position:p,quote:name}]
});
const event=(fromId:string,toId:string,p:number,label:string):ConnectionEvent=>({
  fromId,toId,label,text:label,availableThrough:p,evidence:[{position:p,quote:label}]
});
const chapters=[{start:1,end:10},{start:11,end:25}] as Chapter[];
const facts=[fact('a','The visitor',1),fact('b','The host',1),fact('a','Vale',12,'alias'),fact('c','The messenger',17)];
const events=[event('a','b',4,'asks'),event('b','a',15,'answers'),event('b','c',17,'introduces'),event('a','c',17,'greets')];
const cards=projectPeoplePlaces(facts,25).cards;
const graph=projectStoryGraph(events,cards,25);

test('replay includes relationship and name changes, chapter boundaries and the exact target; no unread ticks',()=>{
  assert.deepEqual(replayStops(graph,cards,chapters,0,20,20),[0,4,10,12,15,17,20]);
  assert.deepEqual(replayStops(graph,cards,chapters,10,14,20),[10,12,14]);
  assert.deepEqual(replayStops(graph,cards,chapters,13,18,20),[13,15,17,18]);
  assert.deepEqual(replayStops(graph,cards,chapters,16,17,20),[16,17]);
  assert.deepEqual(replayStops(graph,cards,chapters,11,25,20),[]);
  assert.deepEqual(replayStops(graph,cards,chapters,1,0,0),[]);
});

test('reprojecting a later graph for playback matches a fresh source snapshot at every earlier paragraph',()=>{
  for(let p=25;p>=0;p--){
    const replay=projectStoryGraph(graph.edges.flatMap(e=>e.history),cards,p);
    assert.deepEqual(replay,projectStoryGraph(events,projectPeoplePlaces(facts,p).cards,p));
    if(p<12)assert.doesNotMatch(JSON.stringify(replay),/Vale/);
    if(p<15)assert.doesNotMatch(JSON.stringify(replay),/answers/);
    if(p<17)assert.doesNotMatch(JSON.stringify(replay),/messenger|greets/);
  }
});
