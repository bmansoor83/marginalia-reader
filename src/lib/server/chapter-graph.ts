import './chapter-workflow-store';
import {randomUUID} from 'node:crypto';
import type {BookDetail,Chapter,GraphBuildStatus,GraphEventAnnotation,GraphParticipantKind} from '../contracts';
import {buildEditorialUnits} from '../reader/editorial-units';
import {getBook,libraryDatabase as db} from './storage';
import {extractTerraUnit,type ExtractedGraphRow,type TerraCallReceipt} from './terra-extractor';

db.exec(`CREATE TABLE IF NOT EXISTS graph_chapters (
 book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, rev INTEGER NOT NULL, chapter TEXT NOT NULL,
 state TEXT NOT NULL, total INTEGER NOT NULL, owner TEXT NOT NULL, heartbeat INTEGER NOT NULL, message TEXT,
 PRIMARY KEY(book,rev,chapter));
 CREATE TABLE IF NOT EXISTS graph_units (
 book TEXT NOT NULL, rev INTEGER NOT NULL, chapter TEXT NOT NULL, pos INTEGER NOT NULL,
 release_at INTEGER NOT NULL, rows TEXT NOT NULL,
 PRIMARY KEY(book,rev,chapter,pos), FOREIGN KEY(book,rev,chapter) REFERENCES graph_chapters ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS graph_receipts (
 book TEXT NOT NULL, rev INTEGER NOT NULL, chapter TEXT NOT NULL, pos INTEGER NOT NULL, receipt TEXT NOT NULL,
 FOREIGN KEY(book,rev,chapter) REFERENCES graph_chapters ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS graph_receipts_chapter ON graph_receipts(book,rev,chapter);`);
type Key=[string,number,string];
const lease=4*60*1000;
const key=(b:BookDetail,c:Chapter):Key=>[b.id,b.revision,c.id];
const unitsFor=(b:BookDetail,c:Chapter)=>buildEditorialUnits(b.paragraphs.filter(p=>p.chapterId===c.id));
type GraphJob={chapter:string;state:GraphBuildStatus['state'];heartbeat:number;total:number;message:string|null;owner:string};
function status(k:Key,j:GraphJob):GraphBuildStatus {
 const stale=j.state==='running'&&Date.now()-j.heartbeat>lease;
 const {n}=db.prepare('SELECT count(*) n FROM graph_units WHERE book=? AND rev=? AND chapter=?').get(...k)!;
 const cost=db.prepare("SELECT sum(json_extract(receipt,'$.usd')) usd,count(*)-count(json_extract(receipt,'$.usd')) unpriced FROM graph_receipts WHERE book=? AND rev=? AND chapter=?").get(...k)!;
 return {chapterId:j.chapter,state:stale?'paused':j.state,total:j.total,done:Number(n),usd:Number(cost.usd||0),unpriced:Number(cost.unpriced||0),...(j.message?{message:j.message}:{})};
}
export function chapterBuilds(book:BookDetail):GraphBuildStatus[]{
 return (db.prepare('SELECT * FROM graph_chapters WHERE book=? AND rev=?').all(book.id,book.revision) as unknown as GraphJob[]).map(j=>status([book.id,book.revision,j.chapter],j));
}
export class ChapterBusy extends Error {}
export function claimChapter(book:BookDetail,chapter:Chapter){
 const k=key(book,chapter), total=unitsFor(book,chapter).length,token=randomUUID(),now=Date.now();
 db.exec('BEGIN IMMEDIATE');
 try{
  const jobs=db.prepare('SELECT * FROM graph_chapters WHERE book=? AND rev=?').all(book.id,book.revision) as unknown as GraphJob[];
  const previous=jobs.find(j=>j.chapter===chapter.id);
  if(previous&&(previous.state==='complete'||(previous.state==='running'&&now-previous.heartbeat<=lease))){
   const build=status(k,previous);db.exec('COMMIT');return {build,token:null};
  }
  if(jobs.some(j=>j.chapter!==chapter.id&&j.state==='running'&&now-j.heartbeat<=lease))throw new ChapterBusy('Finish the current chapter before building another.');
  db.prepare(`INSERT INTO graph_chapters(book,rev,chapter,state,total,owner,heartbeat) VALUES(?,?,?,'running',?,?,?)
   ON CONFLICT(book,rev,chapter) DO UPDATE SET state='running',owner=excluded.owner,heartbeat=excluded.heartbeat,message=NULL`).run(...k,total,token,now);
  const build=status(k,{chapter:chapter.id,state:'running',heartbeat:now,total,message:null,owner:token});db.exec('COMMIT');return {build,token};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
type Extractor=typeof extractTerraUnit;
export async function runChapter(book:BookDetail,chapter:Chapter,owner:string,extract:Extractor=extractTerraUnit,shouldContinue:()=>boolean=()=>true){
 const k=key(book,chapter);
 const beat=db.prepare("UPDATE graph_chapters SET heartbeat=? WHERE book=? AND rev=? AND chapter=? AND owner=? AND state='running'");
 const owned=()=>Number(beat.run(Date.now(),...k,owner).changes)>0;
 if(!owned())return;
 const heartbeat=setInterval(owned,20_000);heartbeat.unref();
 const done=new Set(db.prepare('SELECT pos FROM graph_units WHERE book=? AND rev=? AND chapter=?').all(...k).map(x=>Number(x.pos)));
 const pending=unitsFor(book,chapter).filter(u=>!done.has(u.start));
 let failed=false, message='';
 const record=db.prepare('INSERT INTO graph_receipts VALUES(?,?,?,?,?)');
 async function worker(){
  while(!failed&&pending.length&&owned()&&shouldContinue()){
   const u=pending.shift()!;
   try{
    const rows=await extract(book,u,(r:TerraCallReceipt)=>{record.run(...k,u.start,JSON.stringify(r));});
    if(!owned())return;
    const release=Math.min(chapter.end,chapter.start+Math.floor((u.end-chapter.start)/4)*4+3);
    for(const row of rows){
     if(!row.actor.trim()||!row.recipient.trim()||row.actor.trim().toLowerCase()===row.recipient.trim().toLowerCase()||!row.label.trim()||!row.text.trim()||!row.evidence.length||row.evidence.some(e=>e.position<u.start||e.position>u.end||!e.quote.trim()||!book.paragraphs[e.position-1]?.text.includes(e.quote)))throw new Error('Could not verify the source for this passage.');
    }
    db.prepare('INSERT INTO graph_units VALUES(?,?,?,?,?,?)').run(...k,u.start,release,JSON.stringify(rows));
   }catch(e){failed=true;message=e instanceof Error&&/^(OpenAI request failed \(\d+\)|Analysis input exceeds|Could not verify)/.test(e.message)?e.message:'Terra could not finish this passage. Completed passages are saved.';}
  }
 }
 try{
  await Promise.all([worker(),worker(),worker()]);
  if(owned()){
   const result=db.prepare('SELECT count(*) n FROM graph_units WHERE book=? AND rev=? AND chapter=?').get(...k)!;
   const complete=!failed&&Number(result.n)===unitsFor(book,chapter).length;
   db.prepare('UPDATE graph_chapters SET state=?,message=?,heartbeat=? WHERE book=? AND rev=? AND chapter=? AND owner=?').run(complete?'complete':!shouldContinue()?'paused':'failed',complete?null:message||'Build interrupted.',Date.now(),...k,owner);
  }
 }finally{clearInterval(heartbeat);}
}
export function publishedGraphChapters(book:BookDetail,cutoff:number){
 const chapters=new Set(db.prepare("SELECT chapter FROM graph_chapters WHERE book=? AND rev=? AND state='complete' AND chapter NOT IN (SELECT chapter FROM chapter_workflows WHERE book=? AND rev=? AND (state='complete' OR legacy=0))").all(book.id,book.revision,book.id,book.revision).map(r=>String(r.chapter)));
 const units=db.prepare(`SELECT u.release_at,u.rows FROM graph_units u JOIN graph_chapters c USING(book,rev,chapter)
 WHERE u.book=? AND u.rev=? AND c.state='complete' AND u.chapter NOT IN (SELECT chapter FROM chapter_workflows WHERE book=u.book AND rev=u.rev AND (state='complete' OR legacy=0)) AND u.release_at<=? ORDER BY u.pos`).all(book.id,book.revision,cutoff);
 return {chapters,rows:units.flatMap(r=>(JSON.parse(String(r.rows)) as ExtractedGraphRow[]).map(row=>({...row,availableThrough:Number(r.release_at)})))};
}

export type GraphRefinement={start:number;identities?:import('../reader/graph-identities').GraphIdentityAssertion[];additions:Array<ExtractedGraphRow & {availableThrough:number;sourceThrough:number}>;annotations?:GraphEventAnnotation[];participantKinds?:GraphParticipantKind[]};
db.exec('CREATE TABLE IF NOT EXISTS graph_refinements(book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,rev INTEGER NOT NULL,data TEXT NOT NULL)');
export function graphRefinement(book:BookDetail):GraphRefinement|undefined {const r=db.prepare('SELECT data FROM graph_refinements WHERE book=? AND rev=?').get(book.id,book.revision);return r?JSON.parse(String(r.data)):undefined;}
export function saveGraphRefinement(book:BookDetail,data:GraphRefinement){
 if(!Number.isSafeInteger(data.start)||data.start<1||data.start>book.paragraphCount)throw Error('Invalid refinement start');
 if(getBook(book.id)?.revision!==book.revision)throw Error('Stale refinement edition');
 for(const a of data.additions)if(!Number.isSafeInteger(a.availableThrough)||!Number.isSafeInteger(a.sourceThrough)||a.sourceThrough<data.start||a.availableThrough<data.start||a.availableThrough>book.paragraphCount||a.sourceThrough>a.availableThrough||!a.actor.trim()||!a.recipient.trim()||a.actor.trim().toLowerCase()===a.recipient.trim().toLowerCase()||!a.label.trim()||!a.text.trim()||!a.evidence.length||a.evidence.some(e=>!Number.isSafeInteger(e.position)||e.position<data.start||e.position>a.sourceThrough||!e.quote.trim()||!book.paragraphs[e.position-1]?.text.includes(e.quote)))throw Error('Invalid refinement provenance');
 for(const l of data.identities??[])if(l.fromId===l.toId||!Number.isSafeInteger(l.availableThrough)||!Number.isSafeInteger(l.sourceThrough)||l.availableThrough<data.start||l.availableThrough>book.paragraphCount||l.sourceThrough>l.availableThrough||!l.evidence.length||l.evidence.some(e=>!e.quote.trim()||e.position>l.sourceThrough||!book.paragraphs[e.position-1]?.text.includes(e.quote)))throw Error('Invalid identity provenance');
 const valid=(a:GraphEventAnnotation|GraphParticipantKind)=>Number.isSafeInteger(a.availableThrough)&&Number.isSafeInteger(a.sourceThrough)&&a.availableThrough>=data.start&&a.availableThrough<=book.paragraphCount&&a.sourceThrough>=data.start&&a.sourceThrough<=a.availableThrough&&a.evidence.length>0&&a.evidence.every(e=>Number.isSafeInteger(e.position)&&e.position>=1&&e.position<=a.sourceThrough&&!!e.quote.trim()&&book.paragraphs[e.position-1]?.text.includes(e.quote));
 const times=['current','earlier','habitual','future','timeless','unknown'],modes=['narrated','recollection','reported','plan','hypothetical','dream','unknown'];
 for(const a of data.annotations??[])if(!valid(a)||!a.eventKey||!a.fromId.trim()||!a.toId.trim()||a.fromId===a.toId||(a.context&&(!times.includes(a.context.time)||(a.context.aboutTime!==null&&!times.includes(a.context.aboutTime))||!modes.includes(a.context.mode))))throw Error('Invalid event annotation provenance');
 for(const k of data.participantKinds??[])if(!valid(k)||!k.entityId.trim()||!['person','group','place','animal','object'].includes(k.kind))throw Error('Invalid participant kind provenance');
 db.prepare('INSERT INTO graph_refinements VALUES(?,?,?) ON CONFLICT(book) DO UPDATE SET rev=excluded.rev,data=excluded.data').run(book.id,book.revision,JSON.stringify(data));
}
