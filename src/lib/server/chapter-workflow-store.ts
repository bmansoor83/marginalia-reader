import {createHash} from 'node:crypto';
import type {BookDetail,ConnectionEvent,KnowledgeEdit,KnowledgeFinding,PeoplePlaceFact} from '../contracts';
import {libraryDatabase as db} from './storage';
import {explicitName} from './explicit-name';
import {repairPreparedIdentity} from './prepared-identity-repair';
import {sourceFinding} from './source-quotation';

db.exec(`CREATE TABLE IF NOT EXISTS chapter_workflows(book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,rev INTEGER NOT NULL,chapter TEXT NOT NULL,state TEXT NOT NULL,phase TEXT NOT NULL,owner TEXT,heartbeat INTEGER NOT NULL,legacy INTEGER NOT NULL DEFAULT 0,message TEXT,PRIMARY KEY(book,rev,chapter));
CREATE TABLE IF NOT EXISTS chapter_windows(book TEXT NOT NULL,rev INTEGER NOT NULL,chapter TEXT NOT NULL,ending INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(book,rev,chapter,ending),FOREIGN KEY(book,rev,chapter) REFERENCES chapter_workflows ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS chapter_workflow_receipts(book TEXT NOT NULL,rev INTEGER NOT NULL,chapter TEXT NOT NULL,stage TEXT NOT NULL,data TEXT NOT NULL,FOREIGN KEY(book,rev,chapter) REFERENCES chapter_workflows ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS chapter_workflow_steps(book TEXT NOT NULL,rev INTEGER NOT NULL,chapter TEXT NOT NULL,step TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(book,rev,chapter,step),FOREIGN KEY(book,rev,chapter) REFERENCES chapter_workflows ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS knowledge_edits(id TEXT PRIMARY KEY,book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,rev INTEGER NOT NULL,sequence INTEGER NOT NULL,active INTEGER NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge_versions(book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,version INTEGER NOT NULL);`);
export type PreparedWindow={basisKey?:string;basisThrough?:number;facts:PeoplePlaceFact[];events:ConnectionEvent[];findings:KnowledgeFinding[]};
export function knowledgeVersion(book:BookDetail){return Number(db.prepare('SELECT version FROM knowledge_versions WHERE book=?').get(book.id)?.version??0);}
export function activeEdits(book:BookDetail,cutoff:number):KnowledgeEdit[]{return db.prepare('SELECT data FROM knowledge_edits WHERE book=? AND rev=? AND active=1 ORDER BY sequence').all(book.id,book.revision).map(r=>JSON.parse(String(r.data)) as KnowledgeEdit).filter(e=>e.availableThrough<=cutoff);}
export function preparedWindows(book:BookDetail,cutoff:number,includeStaged=false):PreparedWindow[]{return db.prepare(`SELECT w.data FROM chapter_windows w JOIN chapter_workflows j USING(book,rev,chapter) WHERE w.book=? AND w.rev=? AND w.ending<=? ${includeStaged?'':"AND j.state='complete'"} ORDER BY w.ending`).all(book.id,book.revision,cutoff).map(r=>JSON.parse(String(r.data)) as PreparedWindow).filter(w=>windowCurrent(book,w)).map(w=>repairPreparedIdentity(book,w));}
export function preparedSource(book:BookDetail,cutoff:number){
 // Inspect the containing window, even mid-window, but only after publication.
 // Its events, review decisions and ordinary facts keep their original release.
 const chapter=book.chapters.find(c=>c.start<=cutoff&&cutoff<=c.end);
 const next=chapter&&db.prepare('SELECT min(ending) AS ending FROM chapter_windows WHERE book=? AND rev=? AND chapter=? AND ending>=?').get(book.id,book.revision,chapter.id,cutoff);
 const end=Number(next?.ending??cutoff);
 const windows=preparedWindows(book,end);
 const facts:PeoplePlaceFact[]=[], events:ConnectionEvent[]=[];
 const edits=activeEdits(book,cutoff),decisions=new Map(edits.filter(e=>e.kind==='decision').map(e=>[e.findingId,e]));
 const labels=new Map<string,Set<string>>(),owners=new Map<string,Set<string>>();
 const key=(s:string)=>s.trim().toLowerCase().replace(/^(the|a|an)\s+/,'');
 for(const w of windows){
  const additions:PeoplePlaceFact[]=[];
  for(const f of w.facts){
   let visible=f;
   if(f.role==='alias'&&w.basisThrough!==undefined&&f.evidence.every(e=>e.position<=cutoff)){
    const names=[...(labels.get(f.entityId)??[])].filter(n=>owners.get(key(n))?.size===1);
    visible=explicitName(book,f,names,w.basisThrough)??f;
   }
   if(visible.availableThrough<=cutoff)additions.push(visible);
  }
  facts.push(...additions);
  // Only labels established before the next preparation window may identify its speaker.
  for(const f of additions){
   if(f.kind!=='person'||!['introduction','alias','alternate-name'].includes(f.role))continue;
   const names=labels.get(f.entityId)??new Set<string>(),ids=owners.get(key(f.name))??new Set<string>();
   labels.set(f.entityId,names.add(f.name));owners.set(key(f.name),ids.add(f.entityId));
  }
  events.push(...w.events.filter(e=>e.availableThrough<=cutoff));
 }
 for(const finding of windows.flatMap(w=>w.findings).filter(f=>f.availableThrough<=cutoff)){
  const d=decisions.get(finding.id);if(!d?.accept||finding.verdict==='supported')continue;
  const quoted=sourceFinding(book,finding);if(!quoted)continue;
  // Approval is a new interpretation at the current boundary, never backdated.
  facts.push(...quoted.proposal.facts.map(f=>({...f,availableThrough:Math.max(f.availableThrough,d.availableThrough)})));
  events.push(...quoted.proposal.events.map(e=>({...e,availableThrough:Math.max(e.availableThrough,d.availableThrough)})));
 }
 return {facts,events,edits:edits.filter(e=>e.kind!=='decision')};
}
export function workflowFindings(book:BookDetail,cutoff:number){
 const decisions=new Map(activeEdits(book,cutoff).filter(e=>e.kind==='decision').map(e=>[e.findingId,e]));
 return preparedWindows(book,cutoff).flatMap(w=>w.findings).map(f=>sourceFinding(book,f)).filter(f=>f!==null).map(f=>({...f,decision:decisions.has(f.id)?decisions.get(f.id)!.accept?'accepted' as const:'dismissed' as const:'pending' as const}));
}

export function knowledgeKey(book:BookDetail,cutoff:number){const edits=activeEdits(book,cutoff).filter(e=>e.kind!=='decision'||e.accept);return edits.length?createHash('sha256').update(JSON.stringify(edits.map(e=>e.id))).digest('hex'):'';}

export function windowCurrent(book:BookDetail,w:PreparedWindow){return w.basisThrough===undefined||w.basisKey===knowledgeKey(book,w.basisThrough);}
export function completedWorkflowChapters(book:BookDetail){return new Set(db.prepare("SELECT chapter FROM chapter_workflows WHERE book=? AND rev=? AND state='complete'").all(book.id,book.revision).map(r=>String(r.chapter)));}
