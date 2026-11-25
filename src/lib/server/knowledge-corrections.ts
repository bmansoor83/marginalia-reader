import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {BookDetail,KnowledgeEdit} from '../contracts';
import {libraryDatabase as db} from './storage';
import {knowledgeVersion,workflowFindings} from './chapter-workflow-store';
import {projectKnowledge} from './knowledge';
import {graphEventKey} from '../reader/graph-context';
const schema=z.object({kind:z.enum(['merge','entity','event','split','decision']),entityId:z.string().optional(),targetId:z.string().optional(),name:z.string().trim().min(1).max(120).optional(),entityKind:z.enum(['person','group','place','object','animal']).optional(),eventKey:z.string().max(12000).optional(),fromId:z.string().optional(),toId:z.string().optional(),label:z.string().trim().min(1).max(200).optional(),text:z.string().trim().min(1).max(2000).optional(),context:z.object({time:z.enum(['current','earlier','habitual','future','timeless','unknown']),aboutTime:z.enum(['current','earlier','habitual','future','timeless','unknown']).nullable(),mode:z.enum(['narrated','recollection','reported','plan','hypothetical','dream','unknown'])}).strict().optional(),hidden:z.boolean().optional(),findingId:z.string().optional(),accept:z.boolean().optional()}).strict();
export class CorrectionConflict extends Error{}
export function correctionView(book:BookDetail,cutoff:number){
 return {version:knowledgeVersion(book),findings:workflowFindings(book,cutoff),history:db.prepare('SELECT data,active FROM knowledge_edits WHERE book=? AND rev=? ORDER BY sequence DESC').all(book.id,book.revision).map(r=>({...JSON.parse(String(r.data)) as KnowledgeEdit,active:!!r.active})).filter(e=>e.availableThrough<=cutoff)};
}
export function changeKnowledge(book:BookDetail,cutoff:number,version:number,input:unknown,undo?:string){
 if(!Number.isSafeInteger(cutoff)||cutoff<1||cutoff>book.progress.cutoff)throw Error('Corrections must stay within your read mark.');
 const parsed=undo?null:schema.parse(input),snapshot=projectKnowledge(book,cutoff),cards=snapshot.peoplePlaces?.cards??snapshot.graphCards??[],events=snapshot.storyGraph?.edges.flatMap(e=>e.history)??[];
 const card=(id:string|undefined)=>cards.find(c=>c.id===id);
 if(parsed){
  if(parsed.kind==='merge'){
   const a=card(parsed.entityId),b=card(parsed.targetId);if(!a||!b||a.id===b.id||a.kind!==b.kind)throw Error('Merge two distinct entries of the same kind. Correct their kind first if needed.');
  }else if(parsed.kind==='entity'){
   if(!card(parsed.entityId)||!parsed.name&&!parsed.entityKind)throw Error('Choose an entry and a name or kind.');
  }else if(parsed.kind==='event'||parsed.kind==='split'){
   const event=events.find(e=>graphEventKey(e)===parsed.eventKey);if(!event)throw Error('Choose a visible connection occurrence.');
   if(parsed.kind==='split'&&(!parsed.name||![event.fromId,event.toId].includes(parsed.entityId!)))throw Error('Choose the participant to separate and a name.');
   if(parsed.kind==='event'&&(!card(parsed.fromId??event.fromId)||!card(parsed.toId??event.toId)||(parsed.fromId??event.fromId)===(parsed.toId??event.toId)))throw Error('Choose two distinct known participants.');
  }else{const finding=workflowFindings(book,cutoff).find(f=>f.id===parsed.findingId&&f.verdict!=='supported');if(!finding||parsed.accept===undefined)throw Error('Choose a pending source check.');if(parsed.accept&&finding.proposal.events.some(e=>!card(e.fromId)||!card(e.toId)))throw Error('Resolve the participant source checks first, then keep this connection.');}
 }
 db.exec('BEGIN IMMEDIATE');
 try{
  if(knowledgeVersion(book)!==version)throw new CorrectionConflict('Knowledge changed in another window. Reload the checks before saving.');
  if(undo){const r=db.prepare('SELECT data,active FROM knowledge_edits WHERE id=? AND book=? AND rev=?').get(undo,book.id,book.revision);if(!r||!r.active||JSON.parse(String(r.data)).availableThrough>cutoff)throw Error('This correction cannot be undone here.');db.prepare('UPDATE knowledge_edits SET active=0 WHERE id=?').run(undo);}
  else{const edit:KnowledgeEdit={...parsed!,id:randomUUID(),availableThrough:cutoff};db.prepare('INSERT INTO knowledge_edits VALUES(?,?,?,?,1,?)').run(edit.id,book.id,book.revision,version+1,JSON.stringify(edit));}
  db.prepare('INSERT INTO knowledge_versions VALUES(?,?) ON CONFLICT(book) DO UPDATE SET version=excluded.version').run(book.id,version+1);
  db.exec('COMMIT');return correctionView(book,cutoff);
 }catch(error){db.exec('ROLLBACK');throw error;}
}
