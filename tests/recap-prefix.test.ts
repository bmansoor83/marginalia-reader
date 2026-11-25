import test from 'node:test';
import assert from 'node:assert/strict';
import type {BookDetail,Summary} from '../src/lib/contracts';
import {readingPointRecaps} from '../src/lib/reader/recap-prefix';
test('a reading point uses its closest earlier review; rewinding drops later reviews and their citations',()=>{
 const book={revision:0,paragraphCount:5,chapters:[{id:'c',start:1,end:5}],scenes:[{id:'s',start:1,end:5}],paragraphs:Array.from({length:5},()=>({chapterId:'c',sceneId:'s'}))} as BookDetail;
 const row=(level:Summary['level'],start:number,end:number,text:string):Summary=>({id:text,level,start,end,text,availableThrough:end,evidence:[{position:end,quote:text}],revision:0,origin:'model'});
 const visible=[1,2,3,4,5].map(i=>row('paragraph',i,i,'Line '+i));
 visible.push(row('chapter',1,5,'The hidden ending'),row('chapter',1,3,'Reviewed through three'),row('scene',1,3,'Reviewed scene'));
 assert.match(readingPointRecaps(book,visible,4).find(s=>s.level==='chapter')!.text,/Reviewed through three\n\nFrom the pages you’ve read: Line 4/);
 for(const s of readingPointRecaps(book,visible,2)){assert(!/Reviewed|ending|Line [345]/.test(s.text));assert(s.evidence.every(e=>e.position<=2));}
 assert.deepEqual(readingPointRecaps(book,visible,0),[]);
});
