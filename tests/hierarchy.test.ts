import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BookDetail, Summary } from '../src/lib/contracts';
import { DEFAULT_PREFERENCES } from '../src/lib/contracts';
import { childUnits, overviewUnit, summaryForUnit, adjacentUnitPosition } from '../src/lib/reader/hierarchy';
import { HierarchyCanvas } from '../src/components/hierarchy-canvas';

const book: BookDetail = {
  id:'fixture',title:'A journey',author:'Test',paragraphCount:42,chapterCount:7,createdAt:'',analysisThrough:42,revision:2,isSample:true,
  chapters:Array.from({length:7},(_,i)=>({id:`c${i}`,title:`Chapter ${i+1}`,href:`c${i}.xhtml`,start:i*6+1,end:i*6+6})),
  scenes:Array.from({length:14},(_,i)=>({id:`s${i}`,chapterId:`c${Math.floor(i/2)}`,start:i*3+1,end:i*3+3})),
  paragraphs:Array.from({length:42},(_,i)=>({id:`p${i+1}`,position:i+1,chapterId:`c${Math.floor(i/6)}`,sceneId:`s${Math.floor(i/3)}`,href:'',text:`Source ${i+1}`,html:''})),
  pages:[],progress:{position:1,cutoff:42,zoom:'book'},preferences:DEFAULT_PREFERENCES,epubUrl:'',
};
const unit=overviewUnit(book,'chapter',1,42)!;
const summary:Summary={id:'summary',level:'chapter',start:1,end:6,text:'Ready chapter.',evidence:[{position:1,quote:'Source 1'}],availableThrough:6,revision:2,origin:'sample'};

test('each higher level gathers every direct child in reading order',()=>{
  assert.deepEqual(childUnits(book,overviewUnit(book,'scene',2,42)!).map(u=>[u.level,u.start,u.end]),[['paragraph',1,1],['paragraph',2,2],['paragraph',3,3]]);
  assert.deepEqual(childUnits(book,unit).map(u=>[u.level,u.start,u.end]),[['scene',1,3],['scene',4,6]]);
  const chapters=childUnits(book,overviewUnit(book,'book',20,42)!);
  assert.equal(chapters.length,7,'must not truncate the overview to five children');
  assert.deepEqual(chapters.map(u=>u.start),[1,7,13,19,25,31,37]);
});

test('partial chapters and scenes are clipped before summaries or labels are selected',()=>{
  const partial=overviewUnit(book,'book',1,8)!;
  const children=childUnits(book,partial);
  assert.equal(children.length,2);
  assert.deepEqual(children.map(u=>[u.start,u.end,u.partial]),[[1,6,false],[7,8,true]]);
  assert.deepEqual(childUnits(book,children[1]).map(u=>[u.start,u.end,u.partial]),[[7,8,true]]);
  assert.equal(overviewUnit(book,'scene',10,8),null);
  assert.equal(overviewUnit(book,'book',1,0),null);
});

test('summary matching rejects later interpretations, stale revisions, broader ranges and future evidence',()=>{
  const poisoned=[{...summary,availableThrough:7},{...summary,revision:1},{...summary,end:7},{...summary,evidence:[{position:7,quote:'Future'}]},{...summary,evidence:[]}];
  assert.equal(summaryForUnit(poisoned,unit,2),undefined);
  assert.equal(summaryForUnit([...poisoned,summary],unit,2),summary);
});

test('overview renders every child and drills down one semantic level, with reversible layers',()=>{
  const parent=overviewUnit(book,'book',1,42)!;
  const summaries=childUnits(book,parent).map((child,i):Summary=>({...summary,id:`chapter-${i}`,start:child.start,end:child.end,availableThrough:child.end,evidence:[{position:child.start,quote:`Source ${child.start}`}],text:`Synopsis for chapter ${i+1}.`}));
  const render=(layered:boolean)=>renderToStaticMarkup(createElement(HierarchyCanvas,{book,unit:parent,summaries,layered,busy:false,onZoom:()=>{},onPrepare:()=>{}}));
  const html=render(true);
  assert.equal((html.match(/Synopsis for chapter/g)||[]).length,7);
  assert.match(html,/Zoom into chapter 7/);
  assert.match(html,/hierarchy-underlay/);
  assert.doesNotMatch(render(false),/hierarchy-underlay/);
});

test('partial overview never renders future source or future summaries, even in its background',()=>{
  const html=renderToStaticMarkup(createElement(HierarchyCanvas,{book,unit:overviewUnit(book,'chapter',1,2),summaries:[{...summary,text:'SECRET future synopsis'}],layered:true,busy:false,onZoom:()=>{},onPrepare:()=>{}}));
  assert.doesNotMatch(html,/SECRET|Source 3|Scene 2|Paragraphs 1–6/);
  assert.match(html,/Scene 1 · so far/);
});

test('higher-level previous/next navigation moves between structural units',()=>{
  assert.equal(adjacentUnitPosition(book,'scene',2,1),4);
  assert.equal(adjacentUnitPosition(book,'chapter',4,1),7);
  assert.equal(adjacentUnitPosition(book,'chapter',10,-1),1);
  assert.equal(adjacentUnitPosition(book,'scene',1,-1),null);
  assert.equal(adjacentUnitPosition(book,'chapter',42,1),null);
  assert.equal(adjacentUnitPosition(book,'book',1,1),null);
});

test('scene overviews align reviewed fragment groups and reject partial or unreviewed groups',()=>{
  const source=book.paragraphs.map((p,index)=>index<3?{...p,text:['Life','before','death.'][index]}:p);
  const trial={...book,paragraphs:source};
  const group:Summary={...summary,level:'paragraph',start:1,end:3,availableThrough:3,origin:'extract',text:'Life before death.',evidence:source.slice(0,3).map(p=>({position:p.position,quote:p.text}))};
  const scene=overviewUnit(trial,'scene',1,3)!;
  assert.deepEqual(childUnits(trial,scene,[group]).map(p=>[p.start,p.end]),[[1,3]]);
  assert.equal(childUnits(trial,scene,[{...group,origin:'model'}]).length,3);
  const html=renderToStaticMarkup(createElement(HierarchyCanvas,{book:trial,unit:scene,summaries:[group],layered:true,busy:false,onZoom:()=>{},onPrepare:()=>{}}));
  assert.match(html,/Paragraphs 1–3/);
  assert.equal((html.match(/class="hierarchy-entry is-layered"/g)||[]).length,1);
  assert.match(html,/Life before death\./);
  const partial=overviewUnit(trial,'scene',1,2)!;
  assert.equal(childUnits(trial,partial,[group]).length,2);
  const clipped=renderToStaticMarkup(createElement(HierarchyCanvas,{book:trial,unit:partial,summaries:[group],layered:true,busy:false,onZoom:()=>{},onPrepare:()=>{}}));
  assert.doesNotMatch(clipped,/Life before death\.|death\.|Paragraphs 1–3/);
});
