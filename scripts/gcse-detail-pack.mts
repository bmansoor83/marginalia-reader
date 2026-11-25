// Only independently reviewed, published chapters belong in a portable shelf.
// Keep staged windows and transport receipts in the originating library.
import assert from 'node:assert/strict';
import type {BookDetail} from '../src/lib/contracts';
import {libraryDatabase as db} from '../src/lib/server/storage';
import {completedWorkflowChapters,knowledgeVersion,windowCurrent,type PreparedWindow} from '../src/lib/server/chapter-workflow-store';

type ChapterPacket={chapter:string;windows:{ending:number;data:PreparedWindow}[]};

export function exportDetail(book:BookDetail):ChapterPacket[]{
 if(knowledgeVersion(book)!==0)throw Error('Cannot export user corrections in a public shelf.');
 return Array.from(completedWorkflowChapters(book),chapter=>({chapter,windows:db.prepare(
  'SELECT ending,data FROM chapter_windows WHERE book=? AND rev=? AND chapter=? ORDER BY ending'
 ).all(book.id,book.revision,chapter).map(row=>({ending:Number(row.ending),data:JSON.parse(String(row.data))}))}));
}

export function checkDetail(book:BookDetail,chapters:ChapterPacket[]){
 const ids=new Set<string>();
 for(const packet of chapters){
  assert(!ids.has(packet.chapter));ids.add(packet.chapter);
  const chapter=book.chapters.find(c=>c.id===packet.chapter);assert(chapter);
  assert.equal(packet.windows.length,Math.ceil((chapter.end-chapter.start+1)/4));
  for(const [i,w] of packet.windows.entries()){
   const start: number = chapter.start + i * 4;
   assert.equal(w.ending,Math.min(start+3,chapter.end));
   assert.equal(w.data.basisKey,'');assert.equal(w.data.basisThrough,start-1);
   for(const item of [...w.data.facts,...w.data.events,...w.data.findings,...w.data.findings.flatMap(f=>[...f.proposal.facts,...f.proposal.events])]){
    assert.equal(item.availableThrough,w.ending);assert(item.evidence.length);
    assert(item.evidence.every(e=>Number.isInteger(e.position)&&e.position>=1&&e.position<=w.ending&&e.quote.trim()&&book.paragraphs[e.position-1].text.includes(e.quote)));
   }
   assert(w.data.findings.every(f=>f.chapterId===chapter.id&&f.decision==='pending'));
  }
 }
}

export function installDetail(book:BookDetail,chapters:ChapterPacket[]){
 checkDetail(book,chapters);
 if(knowledgeVersion(book)!==0)return; // Never replace local editorial decisions.
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const packet of chapters){
   if(db.prepare('SELECT 1 FROM chapter_workflows WHERE book=? AND rev=? AND chapter=?').get(book.id,book.revision,packet.chapter))continue;
   db.prepare("INSERT INTO chapter_workflows(book,rev,chapter,state,phase,heartbeat) VALUES(?,?,?,'complete','Ready',0)").run(book.id,book.revision,packet.chapter);
   for(const w of packet.windows){assert(windowCurrent(book,w.data));db.prepare('INSERT INTO chapter_windows VALUES(?,?,?,?,?)').run(book.id,book.revision,packet.chapter,w.ending,JSON.stringify(w.data));}
  }
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
