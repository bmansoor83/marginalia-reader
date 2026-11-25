import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PeoplePlacesPanel} from '../src/components/people-places-panel';
import type {BookDetail,ContextSnapshot,PeoplePlaceCard,PeoplePlaceFact} from '../src/lib/contracts';

const fact=(role:PeoplePlaceFact['role'],position:number,text:string):PeoplePlaceFact=>({entityId:'person-one',kind:'person',name:'Traveller',role,text,availableThrough:position,evidence:[{position,quote:`Source at ${position}.`}]});
const book={chapters:[{id:'c1',start:1,end:30},{id:'c2',start:31,end:60}],scenes:[]} as unknown as BookDetail;
function render(cards:PeoplePlaceCard[],position=20,cutoff=20,selected=''){
 const snap={peoplePlaces:{cards}} as ContextSnapshot;
 return renderToStaticMarkup(createElement(PeoplePlacesPanel,{snap,book,cutoff,position,selected,setSelected:()=>{},onClose:()=>{},onEvidence:()=>{}}));
}
const card=(id:string,name:string,kind:PeoplePlaceCard['kind'],facts:PeoplePlaceFact[],aliases:string[]=[]):PeoplePlaceCard=>({id,name,kind,facts,aliases});

test('person cards preserve identity while disclosed aliases share one detail card',()=>{
 const html=render([card('person-one','Traveller','person',[fact('introduction',2,'A lone visitor.'),fact('alias',9,'The visitor is also called Rowan.')],['Rowan'])],20,20,'person-one');
 assert.equal((html.match(/data-entity-id="person-one"/g)||[]).length,1);
 assert.match(html,/Also Rowan/);
 assert.match(html,/data-entity-detail="person-one"/);
 assert.match(html,/Read paragraph 9: Source at 9\./);
 assert.match(html,/data-evidence-position="9"/);
});

test('undisclosed facts and stale selection have no rendered detail or source quote',()=>{
 const html=render([card('person-one','Traveller','person',[fact('introduction',2,'Known introduction.'),fact('detail',22,'Undisclosed future.')])],20,20,'missing');
 assert.doesNotMatch(html,/Undisclosed future|data-entity-detail|Source at 22/);
});

test('setting follows position capped at cutoff, clears on explicit exit and chapter boundary',()=>{
 const entries=[card('room','Quiet room','place',[fact('scene-location',4,'Action in the room.'),fact('scene-exit',12,'The traveller leaves.')]),card('garden','Garden','place',[fact('scene-location',16,'Action in the garden.')])];
 const setting=(html:string)=>html.split('aria-label="Where the action is"')[1].split('</section>')[0];
 assert.match(setting(render(entries,8,20)),/Quiet room/);
 assert.match(setting(render(entries,14,20)),/No confirmed setting/);
 assert.match(setting(render(entries,18,20)),/Garden/);
 assert.match(setting(render(entries,35,40)),/No confirmed setting/);
 assert.match(setting(render(entries,18,10)),/Quiet room/);
});

test('places mentioned never establish the location of action',()=>{
 const html=render([card('city','Distant city','place',[fact('mentioned-place',6,'Someone speaks of the city.')])]);
 assert.match(html,/No confirmed setting/);
 assert.match(html,/Places mentioned/);
 assert.match(html,/Distant city/);
});

test('prior settings stay discoverable and a selected detail follows its own card',()=>{
 const cards=[card('first','First person','person',[fact('introduction',1,'First introduction.')]),card('second','Second person','person',[fact('introduction',2,'Second introduction.')]),card('room','Quiet room','place',[fact('scene-location',4,'Action in the room.'),fact('mentioned-place',7,'The room is recalled.')]),card('garden','Garden','place',[fact('scene-location',16,'Action in the garden.')])];
 const html=render(cards,20,20,'first');
 assert.ok(html.indexOf('data-entity-detail="first"')<html.indexOf('data-entity-id="second"'));
 assert.match(html,/Places visited/);
 assert.equal((html.match(/data-entity-id="room"/g)||[]).length,1);
 assert.equal((html.match(/data-entity-id="garden"/g)||[]).length,1);
 assert.doesNotMatch(html,/Places mentioned/);
});

test('curated animals have an Animals group and a paw icon instead of an object card',()=>{
 const tulip={...fact('introduction',3,'Tulip is a horse.'),entityId:'horse-one',name:'Tulip',kind:'animal' as const};
 const html=render([card('horse-one','Tulip','animal',[tulip])],20,20,'horse-one');
 assert.match(html,/aria-label="Animals"/);
 assert.match(html,/lucide-paw-print/);
 assert.match(html,/data-entity-detail="horse-one"/);
 assert.match(html,/Tulip is a horse/);
 assert.doesNotMatch(html,/aria-label="Objects"|lucide-package/);
});
