import test from 'node:test';
import assert from 'node:assert/strict';
import {ReadingSession} from '../src/lib/reader/reading-session';
const handoff={position:4,cfi:'chapter2#line4',zoom:'text' as const,focus:'help:2:1'};

test('a citation visit can cross chapters, but only real reading writes a bookmark',()=>{
  const session=new ReadingSession<typeof handoff>();
  assert.equal(session.followCitation(5,4,()=>handoff),null);
  const source=session.followCitation(2,4,()=>handoff)!;
  assert.equal(source.position,2);
  assert.deepEqual(session.progressToSave(source),{});
  session.followCitation(1,4,()=>{throw Error('lost original place')});
  assert.deepEqual(session.returnFromCitation(),handoff);
  assert.equal(session.returnFromCitation(),null);
  assert.deepEqual(session.progressToSave({position:3}),{position:3});
});
test('rewinding on a citation cancels the visit; previews keep even explicit changes local',()=>{
  for(const preview of [false,true]){
    const session=new ReadingSession<typeof handoff>(preview);
    session.followCitation(2,4,()=>handoff);
    const {cutoff,restore}=session.changeReadMark(3,4);
    assert.equal(cutoff,3);assert.deepEqual(restore,handoff);
    assert.deepEqual(session.progressToSave({cutoff}),preview?{}:{cutoff});
  }
});
