import {disclosedHair} from './scene-appearance';
import {activeEdits,knowledgeKey} from './chapter-workflow-store';
import { randomUUID } from 'node:crypto';
import type { BookDetail, IllustrationJob, IllustrationResponse, PageIllustration, IllustrationReference, IllustrationSubject } from '../contracts';
import {illustrationSourceContext,illustrationPrompt,settingDatelines} from './illustration-context';
import {compileAppearanceKnowledge,resolveDepictableAppearance,depictionDependenciesCurrent} from './narrative-appearance';
import { getBook, libraryDatabase as db } from './storage';
import {ontologyDependenciesCurrent} from './ontology-visual-profiles';
import { getReaderContext } from './knowledge';
import { containsIllustrationLabel as matches, neutralizeNarrativeContext } from '../illustrations/source';
import { resolveVisualProfiles, visualProfilePrompt, profilesUnchanged } from './visual-profiles';
import type {VisualProfileDependency,DepictionDependency} from '../contracts';

export const IMAGE_MODEL = 'gpt-image-2.5-flare';
const STYLE = 'ink-watercolor-v1', BRIEF = 'scene-appearance-v9';
export const SUBJECTS: IllustrationSubject[] = ['person','thing','place','scene'];
const isSubject = (value: unknown): value is IllustrationSubject => SUBJECTS.includes(value as IllustrationSubject);
db.exec(`CREATE TABLE IF NOT EXISTS page_illustrations (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, page_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE, data TEXT NOT NULL, asset BLOB NOT NULL, PRIMARY KEY(book_id,revision,page_id));
CREATE TABLE IF NOT EXISTS illustration_jobs (id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, page_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS illustration_references (id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, data TEXT NOT NULL, asset BLOB NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS illustration_active ON illustration_jobs(book_id,revision,page_id) WHERE status IN ('queued','running');`);
// Add execution ownership to existing libraries without resetting any image or job.
db.exec('BEGIN IMMEDIATE');
try {
 const columns = db.prepare('PRAGMA table_info(illustration_jobs)').all() as {name:string}[];
 if (!columns.some(c=>c.name==='owner_pid')) db.exec('ALTER TABLE illustration_jobs ADD COLUMN owner_pid INTEGER');
 if (!columns.some(c=>c.name==='execution')) db.exec('ALTER TABLE illustration_jobs ADD COLUMN execution TEXT');
 db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
type StoredIllustration=PageIllustration&{_readerHidden?:boolean;_flags?:{text:string;through:number}[];_knowledgeKey?:string;_depictionDependencies?:DepictionDependency[]};
type StoredReference=IllustrationReference&{_knowledgeKey?:string;_depictionDependencies?:DepictionDependency[]};
function imageList(images:StoredIllustration[],book:BookDetail,bound:number,cutoff:number) {
 const visible:PageIllustration[]=[],readerHiddenImages:{id:string;createdAt:string}[]=[];
 let outsideBoundary=false;
 for(const image of images){
  if(image.availableThrough>bound||!imageCurrent(book,image,bound)){outsideBoundary=true;continue;}
  const {_knowledgeKey,_depictionDependencies,_readerHidden,_flags,...safe}=image;
  if(_readerHidden){readerHiddenImages.push({id:image.id,createdAt:image.createdAt});continue;}
  visible.push({...safe,flaggedDetails:(_flags??[]).filter(f=>f.through<=cutoff).map(f=>f.text),assetUrl:`/api/books/${encodeURIComponent(book.id)}/illustrations/${image.id}/asset?cutoff=${bound}`});
 }
 return {visible,readerHiddenImages,outsideBoundary};
}
function publicReference(reference:IllustrationReference){const {_knowledgeKey,_depictionDependencies,...safe}=reference as StoredReference;return safe;}
function imageCurrent(book:BookDetail,image:PageIllustration,cutoff=image.availableThrough){return ((image as StoredIllustration)._knowledgeKey??'')===knowledgeKey(book,cutoff)&&depictionDependenciesCurrent(book,(image as StoredIllustration)._depictionDependencies??[])&&ontologyDependenciesCurrent(book,image.profileDependencies??[]);}
const parse = <T>(s: string): T => JSON.parse(s) as T;
const now = () => new Date().toISOString();
const configured = () => Boolean(process.env.OPENAI_API_KEY?.trim());
function transaction<T>(fn: () => T): T { db.exec('BEGIN IMMEDIATE'); try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { db.exec('ROLLBACK'); throw e; } }
function validCutoff(c: number) { return Number.isSafeInteger(c) && c >= 0; }
function pageFor(book: BookDetail, pageId: string) { const page = book.pages.find(p => p.id === pageId); if (!page) throw new Error('Page not found'); return page; }
function effective(book: BookDetail, cutoff: number, end: number) { if (!validCutoff(cutoff)) throw new Error('Invalid cutoff'); return Math.min(cutoff, book.progress.cutoff, end); }

/** Fail abandoned work without making an automatic paid retry. A live worker in another
 * Next process remains the owner; a route reload must not cancel its work. */
function reconcileInterruptedJobs(bookId:string) {
 const jobs=db.prepare("SELECT id,data,owner_pid FROM illustration_jobs WHERE book_id=? AND status IN ('queued','running')").all(bookId) as {id:string;data:string;owner_pid:number|null}[];
 for(const row of jobs) {
  if(row.owner_pid && Date.now()-Date.parse(parse<IllustrationJob>(row.data).updatedAt)<360000) { try {process.kill(row.owner_pid,0); continue;} catch(error) {if((error as NodeJS.ErrnoException).code!=='ESRCH') continue;} }
  const job=parse<IllustrationJob>(row.data);
  const failed={...job,status:'failed',updatedAt:now(),error:'Generation was interrupted. Choose Generate or Regenerate to retry.'};
  db.prepare("UPDATE illustration_jobs SET status='failed',data=? WHERE id=? AND status IN ('queued','running')").run(JSON.stringify(failed),row.id);
 }
}
function imageBound(book:BookDetail,image:PageIllustration,cutoff:number) { return effective(book,cutoff,image.entityId ? book.paragraphCount : pageFor(book,image.pageId).end); }

/** Only the chosen paragraph is used: no adjacent scene, external knowledge or character references. */
export function buildIllustrationBrief(book: BookDetail, pageId: string, position: number, cutoff: number, subject: IllustrationSubject = 'scene') {
 if (!isSubject(subject)) throw new Error('Invalid illustration subject.');
 const page = pageFor(book, pageId), bound = effective(book, cutoff, page.end);
 if (!Number.isSafeInteger(position) || position < page.start || position > bound) throw new Error('Choose a read paragraph on this page.');
 const paragraph = book.paragraphs.find(p => p.position === position);
 const scene = paragraph && book.scenes.find(s => s.id === paragraph.sceneId && position >= s.start && position <= s.end);
 if (!paragraph || !scene || paragraph.text.trim().length < 25) throw new Error('Choose another passage with a suitable scene.');
 const labels=getReaderContext(book.id,position)?.peoplePlaces?.cards.flatMap(c=>[c.name,...c.aliases])??[];
 const packet=illustrationSourceContext(book,position,[{position,quote:paragraph.text}],labels,{},paragraph.text);
 const neutral={names:packet.names};
 const prompt=illustrationPrompt(subject,packet.text,`Depict only the single moment in paragraph ${position}: ${packet.target}`);
 return { _knowledgeKey:undefined as string|undefined, prompt, subject, position, quote: paragraph.text.trim().slice(0,240), availableThrough:position, names:neutral.names, entityId:undefined as string|undefined, profileDependencies:[] as VisualProfileDependency[], automaticReferenceIds:[] as string[], appearanceSources:[] as {label:string;position:number}[], scenePeople:[] as string[], depictionDependencies:[] as DepictionDependency[],allowAppearanceReferences:true, visualRequest:undefined as {point:number;entityId?:string;sceneText:string;locationProfileId?:string;interior?:boolean;roomEntityId?:string}|undefined, evidence:packet.evidence };
}
type Brief = ReturnType<typeof buildIllustrationBrief>;
function entityBrief(book:BookDetail,entityId:string,cutoff:number):Brief {
 const bound=effective(book,cutoff,book.paragraphCount);
 const card=getReaderContext(book.id,bound)?.peoplePlaces?.cards.find(c=>c.id===entityId);
 if(!card || card.kind==='animal' || card.kind==='group') throw Error('Choose an eligible person, place or thing.');
 const facts=card.facts.filter(f=>f.availableThrough<=bound && f.evidence.length && f.evidence.every(e=>e.position<=bound && book.paragraphs.find(p=>p.position===e.position)?.text.includes(e.quote)));
 if(!facts.length) throw Error('No eligible source for this subject.');
 const evidence=facts.flatMap(f=>f.evidence), disclosedThrough=Math.max(...facts.map(f=>f.availableThrough),...evidence.map(e=>e.position));
 // A place needs the setting description around its introduction, not just the
 // first mention. Stay in that evidence scene and inside the requested boundary.
 const evidenceThrough=Math.max(...evidence.map(e=>e.position));
 const sourceScene=book.scenes.find(s=>s.start<=evidenceThrough&&evidenceThrough<=s.end);
 const contextPoint=card.kind==='place'&&sourceScene?Math.min(bound,sourceScene.end):disclosedThrough;
 const horizon=Math.max(disclosedThrough,contextPoint);
 const source=facts.map(f=>`${f.text}\n${f.evidence.map(e=>e.quote).join('\n')}`).join('\n').slice(0,12000);
 const labels=getReaderContext(book.id,horizon)?.peoplePlaces?.cards.flatMap(c=>[c.name,...c.aliases])??[card.name];
 const packet=illustrationSourceContext(book,contextPoint,evidence,labels,{},card.name);
 const subject=card.kind==='object'?'thing':card.kind;
 const target=subject==='place'?`An establishing view of the place ${packet.target}. Emphasize spatial layout, architecture and source-supported surroundings. Use modest, ordinary buildings for unspecified architecture; distinctive landmarks require explicit source support. Any people are incidental; do not make a person the focal subject.`:`A standalone illustration of the ${subject} ${packet.target}. Keep identity and appearance distinct from clothing and setting.`;
 return {_knowledgeKey:undefined as string|undefined,prompt:illustrationPrompt(subject,packet.text,target),subject,position:horizon,availableThrough:horizon,quote:source,names:packet.names,entityId,evidence:packet.evidence,profileDependencies:[],automaticReferenceIds:[],appearanceSources:[],scenePeople:[],depictionDependencies:[],allowAppearanceReferences:true,visualRequest:undefined};
}
function row(bookId: string, revision: number, pageId: string) { return db.prepare('SELECT data,asset FROM page_illustrations WHERE book_id=? AND revision=? AND page_id=?').get(bookId,revision,pageId) as {data:string;asset:Uint8Array}|undefined; }
function latestJob(bookId: string, revision: number, pageId: string) { return db.prepare('SELECT data FROM illustration_jobs WHERE book_id=? AND revision=? AND page_id=? ORDER BY rowid DESC LIMIT 1').get(bookId,revision,pageId) as {data:string}|undefined; }
export function getIllustrations(bookId: string, pageId: string, cutoff: number, position?:number, locationProfileId?:string): IllustrationResponse {
 const book=getBook(bookId); if (!book) throw new Error('Book not found');
 reconcileInterruptedJobs(bookId);
 const page=pageFor(book,pageId), bound=effective(book,cutoff,page.end), saved=row(bookId,book.revision,pageId);
 const list=imageList(saved?[parse<StoredIllustration>(saved.data)]:[],book,bound,Math.min(cutoff,book.progress.cutoff));
 const references = listReferences(bookId, book.revision, bound);
 const visual=resolveVisualProfiles(book,Math.min(position??bound,bound),undefined,book.paragraphs.find(p=>p.position===Math.min(position??bound,bound))?.text??'',locationProfileId);
 const compatible=eligibleReferences(book,Math.min(position??bound,bound),visual.subjects,visual.dependencies);
 const j=latestJob(bookId,book.revision,pageId); const job=j ? parse<IllustrationJob>(j.data) : undefined;
 // Job details can contain position/error metadata; hide jobs beyond the current boundary as well.
 return { configured:configured(), provider:'openai', model:IMAGE_MODEL, references:references.map(publicReference), appliedProfiles:visual.profiles,automaticReferenceIds:automaticReferences(compatible).map(r=>r.id),eligibleReferenceIds:compatible.map(r=>r.id), illustration:list.visible[0]??null, readerHiddenImages:list.readerHiddenImages, hidden:list.outsideBoundary, ...(job && (job.availableThrough ?? 0)<=bound ? {job} : {}) };
}
export function getIllustrationAsset(bookId:string, illustrationId:string, cutoff:number) {
 const book=getBook(bookId); if (!book || !validCutoff(cutoff)) return null;
 const saved=db.prepare('SELECT data,asset FROM page_illustrations WHERE book_id=? AND revision=? AND id=?').get(bookId,book.revision,illustrationId) as {data:string;asset:Uint8Array}|undefined;
 if (!saved) return null; const image=parse<StoredIllustration>(saved.data); if(image._readerHidden)return null; const page=book.pages.find(p=>p.id===image.pageId);
 return (image.entityId || page) && image.availableThrough<=imageBound(book,image,cutoff) && imageCurrent(book,image,imageBound(book,image,cutoff)) ? saved.asset : null;
}

export function updateImageFeedback(bookId:string,imageId:string,cutoff:number,action:'hide'|'show'|'flag',note?:string) {
 return transaction(()=>{
  const book=getBook(bookId);
  if(!book||!validCutoff(cutoff))throw Error('Invalid reading boundary.');
  const row=db.prepare('SELECT data FROM page_illustrations WHERE book_id=? AND revision=? AND id=?').get(book.id,book.revision,imageId) as {data:string}|undefined;
  if(!row)throw Error('Illustration unavailable.');
  const image=parse<StoredIllustration>(row.data),bound=imageBound(book,image,cutoff);
  if(image.availableThrough>bound||!imageCurrent(book,image,bound))throw Error('Illustration unavailable.');
  if(action==='flag'){
   const text=note?.trim();
   if(image._readerHidden||!text||text.length>1000)throw Error('Describe the detail in 1–1000 characters.');
   const through=Math.min(cutoff,book.progress.cutoff);
   const flags=image._flags??=[];
   if(!flags.some(f=>f.through===through&&f.text===text))flags.push({text,through});
  }else image._readerHidden=action==='hide';
  db.prepare('UPDATE page_illustrations SET data=? WHERE book_id=? AND revision=? AND id=?').run(JSON.stringify(image),book.id,book.revision,imageId);
 });
}
function listReferences(bookId:string, revision:number, cutoff:number):StoredReference[] {
 const rows=db.prepare('SELECT data FROM illustration_references WHERE book_id=? AND revision=? ORDER BY rowid DESC').all(bookId,revision) as {data:string}[];
 const book=getBook(bookId);return rows.map(r=>parse<StoredReference>(r.data)).filter(r=>book&&referenceCurrent(book,r,cutoff));
}
// Every stored snapshot, including scene references predating entity profiles,
// must satisfy the same freshness checks before its pixels can leave the server.
function referenceCurrent(book:BookDetail,reference:StoredReference,bound:number) {
 return reference.availableThrough<=Math.min(bound,book.progress.cutoff)
  &&(reference._knowledgeKey??'')===knowledgeKey(book,bound)
  &&ontologyDependenciesCurrent(book,reference.profileDependencies??[])
  &&depictionDependenciesCurrent(book,reference._depictionDependencies??[]);
}
function referenceEligible(book:BookDetail,reference:StoredReference,bound:number,dependencies:VisualProfileDependency[],target:{entityId?:string;sceneText?:string;subjects?:string[]}) {
 return referenceCurrent(book,reference,bound)&&referenceCompatible(reference,dependencies)
  &&(target.subjects?Boolean(reference.entityId&&target.subjects.includes(reference.entityId))
   :target.entityId?reference.entityId===target.entityId:matches(target.sceneText??'',reference.label));
}
export function approveReference(bookId:string, illustrationId:string, cutoff:number, label:string) {
 return transaction(()=>{
  const book=getBook(bookId); if (!book || !validCutoff(cutoff)) throw Error('Invalid reference request.');
  const saved=db.prepare('SELECT data,asset FROM page_illustrations WHERE book_id=? AND revision=? AND id=?').get(bookId,book.revision,illustrationId) as {data:string;asset:Uint8Array}|undefined;
  if (!saved) throw Error('Illustration not found.');
  const image=parse<PageIllustration>(saved.data), bound=imageBound(book,image,cutoff), name=image.entityId ? getReaderContext(bookId,image.availableThrough)?.peoplePlaces?.cards.find(c=>c.id===image.entityId)?.name??'' : label.trim();
  if(!imageCurrent(book,image,bound)||image.availableThrough>bound || !name || name.length>100 || (!image.entityId&&!image.evidence.some(e=>matches(e.quote,name)))) throw Error('Choose a label from the eligible source passage.');
  const subject=image.subject ?? 'scene'; const reference:StoredReference={id:randomUUID(),subject,label:name,sourceIllustrationId:image.id,...(image.entityId?{entityId:image.entityId}:{}),profileDependencies:image.profileDependencies,_knowledgeKey:(image as StoredIllustration)._knowledgeKey,_depictionDependencies:(image as StoredIllustration)._depictionDependencies,availableThrough:image.availableThrough,createdAt:now()};
  db.prepare('INSERT INTO illustration_references(id,book_id,revision,data,asset) VALUES(?,?,?,?,?)').run(reference.id,bookId,book.revision,JSON.stringify(reference),saved.asset);
  return publicReference(reference);
 });
}
export function removeReference(bookId:string,id:string,cutoff:number) {
 return transaction(()=>{const book=getBook(bookId); if(!book||!validCutoff(cutoff)) throw Error('Invalid reference request.'); const reference=referenceRow(bookId,book.revision,id); if(!reference || reference.meta.availableThrough>Math.min(cutoff,book.progress.cutoff)) throw Error('Reference not found.'); db.prepare('DELETE FROM illustration_references WHERE id=? AND book_id=?').run(id,bookId);});
}
function referenceRow(bookId:string,revision:number,id:string) {
 const r=db.prepare('SELECT data,asset FROM illustration_references WHERE id=? AND book_id=? AND revision=?').get(id,bookId,revision) as {data:string;asset:Uint8Array}|undefined;
 return r ? {meta:parse<StoredReference>(r.data),asset:r.asset} : null;
}

export function startIllustration(bookId:string, pageId:string, position:number, cutoff:number, regenerate:boolean, subject:IllustrationSubject='scene', referenceId?:string, entityId?:string,locationProfileId?:string) {
 return transaction(()=>{
  const book=getBook(bookId); if (!book) throw new Error('Book not found');
  reconcileInterruptedJobs(bookId);
  compileAppearanceKnowledge(book);
  const brief=entityId ? entityBrief(book,entityId,cutoff) : buildIllustrationBrief(book,pageId,position,cutoff,subject);
  const point=entityId?Math.min(cutoff,book.progress.cutoff):position;
  const sceneText=entityId?brief.quote:book.paragraphs.find(p=>p.position===position)?.text??brief.quote;
  const visual=resolveVisualProfiles(book,point,entityId,sceneText,locationProfileId);
  brief.prompt+=visualProfilePrompt(book,visual.profiles,brief.names);
  const datelines=settingDatelines(book,point,visual.profiles);
  if(datelines.length){
   brief.prompt+='\n\nCHRONOLOGY (source dates)\n'+datelines.map(e=>`Paragraph ${e.position}: ${e.quote}`).join('\n')+'\nEach date belongs to the passage cited. A time change, recollection or different location in the selected moment takes precedence. Use dates for sequence, not as visual design instructions.';
   for(const e of datelines)if(!brief.evidence.some(other=>other.position===e.position&&other.quote.includes(e.quote)))brief.evidence.push(e);
  }
  brief.profileDependencies=visual.dependencies;
  const appearance=resolveDepictableAppearance(book,point,visual.subjects,sceneText,brief.names);
  brief.prompt+=appearance.prompt;brief.depictionDependencies=appearance.dependencies;brief.allowAppearanceReferences=appearance.allowReferences;
  if(!entityId&&appearance.allowReferences){
   for(const card of visual.cards.filter(c=>c.kind==='person'&&visual.subjects.includes(c.id))){
    brief.scenePeople.push(card.id);
    const binding=visual.pronouns.find(p=>p.id===card.id);
    const label=neutralizeNarrativeContext(card.name,{title:book.title,author:book.author},Object.keys(brief.names),brief.names).text;
    if(binding)brief.prompt+='\nIn this moment, the person referred to as '+binding.pronouns+' is '+label+'.';
    if(visual.profiles.some(p=>p.entityId===card.id&&p.details.some(d=>/\bhair\b/i.test(d.text))))continue;
    const hair=disclosedHair(book,point,card);
    if(hair){
     brief.prompt+='\nSource appearance for '+label+': '+hair.detail+'. Preserve the stated hair colour; current scene changes take precedence.';
     brief.appearanceSources.push({label:card.name,position:hair.evidence.position});
     if(!brief.evidence.some(e=>e.position===hair.evidence.position&&e.quote.includes(hair.evidence.quote)))brief.evidence.push(hair.evidence);
    }
   }
  }
  brief.visualRequest={point,entityId,sceneText,locationProfileId,interior:visual.interior,roomEntityId:visual.roomEntityId};
  brief.availableThrough=Math.max(brief.availableThrough,...visual.dependencies.map(d=>d.availableThrough));
  brief.availableThrough=Math.max(brief.availableThrough,...activeEdits(book,Math.min(cutoff,book.progress.cutoff)).filter(e=>e.kind!=='decision'||e.accept).map(e=>e.availableThrough));
  const eligible=eligibleReferences(book,brief.availableThrough,visual.subjects,visual.dependencies).filter(r=>r.availableThrough<=point);
  if(referenceId&&referenceId!=='none'&&!brief.allowAppearanceReferences)throw Error('A concealed appearance cannot use an image reference.');
  if(!referenceId&&brief.allowAppearanceReferences)brief.automaticReferenceIds=automaticReferences(eligible).map(r=>r.id);
  if(referenceId==='none')referenceId=undefined;
  else if(referenceId){
   const ref=referenceRow(bookId,book.revision,referenceId);
   if(!ref||ref.meta.availableThrough>point||!referenceEligible(book,ref.meta,brief.availableThrough,visual.dependencies,
    ref.meta.entityId?{subjects:visual.subjects}:{entityId,sceneText}))throw Error('Reference is not eligible for this passage.');
  }
  brief._knowledgeKey=knowledgeKey(book,brief.availableThrough);
  const slot=entityId ? `entity:${entityId}` : pageId;
  const active=db.prepare("SELECT data FROM illustration_jobs WHERE book_id=? AND revision=? AND page_id=? AND status IN ('queued','running')").get(bookId,book.revision,slot) as {data:string}|undefined;
  if (active) return {job:parse<IllustrationJob>(active.data), started:false};
  const existing=row(bookId,book.revision,pageId);
  if (!entityId && existing && !regenerate) return {job:undefined,started:false};
  if (!configured()) throw new Error('OpenAI image generation is not configured.');
  const timestamp=now(); const job:IllustrationJob={id:randomUUID(),pageId:slot,status:'queued',createdAt:timestamp,updatedAt:timestamp,availableThrough:brief.availableThrough,provider:'openai',model:IMAGE_MODEL,costUsd:null};
  db.prepare('INSERT INTO illustration_jobs(id,book_id,revision,page_id,status,data,owner_pid,execution) VALUES(?,?,?,?,?,?,?,?)').run(job.id,bookId,book.revision,slot,job.status,JSON.stringify(job),process.pid,JSON.stringify({brief,referenceId}));
  return {job,started:true,brief,revision:book.revision,referenceId};
 });
}
type Provider = (prompt:string, reference?:Uint8Array,additionalReferences?:Uint8Array[])=>Promise<{asset:Uint8Array;usage?:unknown}>;
export async function openAIImage(prompt:string, reference?:Uint8Array,additionalReferences:Uint8Array[]=[]) {
 const options={model:IMAGE_MODEL,prompt,n:1,size:'1024x1024',quality:'medium',output_format:'png'};
 const form=reference ? new FormData() : null;
 if (form && reference) { for(const [key,value] of Object.entries(options)) form.append(key,String(value)); for(const [index,asset] of [reference,...additionalReferences].entries())form.append('image[]',new Blob([new Uint8Array(asset)],{type:'image/png'}),`reference-${index+1}.png`); }
 const response=await fetch(`https://api.openai.com/v1/images/${reference?'edits':'generations'}`,{method:'POST',headers:{...(form?{}:{'content-type':'application/json'}),authorization:`Bearer ${process.env.OPENAI_API_KEY}`},body:form ?? JSON.stringify(options),signal:AbortSignal.timeout(300000)});
 if (!response.ok) throw new Error(`Image provider returned HTTP ${response.status}.`);
 const result=await response.json() as {data?:{b64_json?:string}[];usage?:unknown}; const data=result.data?.[0]?.b64_json;
 if (!data) throw new Error('Image provider returned no image.');
 return {asset:Buffer.from(data,'base64'),usage:result.usage};
}
export async function runIllustration(bookId:string, revision:number, job:IllustrationJob, brief:ReturnType<typeof buildIllustrationBrief>, provider:Provider=openAIImage, referenceId?:string) {
 const update=(j:IllustrationJob)=>db.prepare('UPDATE illustration_jobs SET status=?,data=? WHERE id=?').run(j.status,JSON.stringify(j),j.id);
 const running={...job,status:'running' as const,updatedAt:now()};
 const claimed=db.prepare("UPDATE illustration_jobs SET status='running',data=?,owner_pid=? WHERE id=? AND status='queued'").run(JSON.stringify(running),process.pid,job.id);
 if(!claimed.changes) return;
 try {
  const bookBefore=getBook(bookId);
  if(!bookBefore || bookBefore.revision!==revision || bookBefore.progress.cutoff<brief.availableThrough||!briefProfilesCurrent(bookBefore,brief)) throw Error('Reading boundary changed.');
  const ref=referenceId ? referenceRow(bookId,revision,referenceId) : null;
  const automatic=brief.automaticReferenceIds.map(id=>referenceRow(bookId,revision,id));
  if(referenceId||automatic.length){
   const request=brief.visualRequest;
   if(!request||!brief.allowAppearanceReferences)throw Error('Appearance reference unavailable.');
   const visual=resolveVisualProfiles(bookBefore,request.point,request.entityId,request.sceneText,request.locationProfileId);
   const valid=(r:StoredReference,legacy=false)=>r.availableThrough<=request.point&&referenceEligible(bookBefore,r,brief.availableThrough,visual.dependencies,
    legacy&&!r.entityId?{entityId:request.entityId,sceneText:request.sceneText}:{subjects:visual.subjects});
   if(referenceId&&(!ref||!valid(ref.meta,true)))throw Error('Reference is no longer eligible.');
   if(automatic.some(r=>!r||!valid(r.meta)))throw Error('Automatic reference changed.');
  }
  const selected=[...(ref?[ref]:[]),...automatic.filter((r):r is NonNullable<typeof r>=>Boolean(r))];
  const instructions=selected.map((r,index)=>{const target=neutralizeNarrativeContext(r.meta.label,{title:bookBefore.title,author:bookBefore.author},Object.keys(brief.names),{...brief.names}).text;return `Image ${index+1} is an approved appearance reference for the ${r.meta.subject} labelled ${JSON.stringify(target)}. ${r.meta.subject==='person'?'Use it only for facial identity, hair and stable physical appearance. Clothing, accessories, equipment, pose and background must come from the current source context, not the reference image.':r.meta.subject==='place'&&brief.visualRequest?.interior&&r.meta.entityId!==brief.visualRequest.roomEntityId?'Use this parent place reference only for architectural materials and visual language. The current room source defines the interior layout; depict the interior rather than copying the exterior view.':r.meta.subject==='place'?'Use it only for the place’s stable architecture, layout and materials. Occupants, events, lighting and temporary contents must come from the current source context.':'Use it only for the subject’s stable shape and materials. Surroundings, people and events must come from the current source context.'} Approved profile facts and scene-specific source details take precedence over conflicting image details; never infer an unidentified person's identity.`;}).join('\n');
  const prompt=brief.prompt+(instructions?'\n\n'+instructions:'');
  const result=await provider(prompt,selected[0]?.asset,selected.slice(1).map(r=>r.asset));
  transaction(()=>{
   const book=getBook(bookId); const current=db.prepare('SELECT status FROM illustration_jobs WHERE id=?').get(job.id) as {status:string}|undefined;
   if(!book||book.revision!==revision||current?.status!=='running')return;
   if((!brief.entityId&&!book.pages.some(p=>p.id===job.pageId))||!briefProfilesCurrent(book,brief))throw Error('Profiles changed during generation.');
   const createdAt=now(); const image:StoredIllustration={_knowledgeKey:brief._knowledgeKey,id:randomUUID(),bookId,pageId:brief.entityId ? (book.pages.find(p=>p.start<=brief.position&&p.end>=brief.position)?.id ?? '') : job.pageId,revision,sourceStart:Math.min(...brief.evidence.map(e=>e.position)),sourceEnd:brief.position,availableThrough:brief.availableThrough,caption:'An artistic interpretation of the selected passage.',altText:'AI-generated artistic interpretation of the selected passage; visual details have not been reviewed.',evidence:brief.evidence,assetUrl:'',createdAt,model:IMAGE_MODEL,reviewStatus:'unreviewed',styleVersion:STYLE,briefVersion:BRIEF,appearanceSources:brief.appearanceSources,scenePeople:brief.scenePeople,usedReferenceLabels:selected.map(r=>r.meta.label),subject:brief.subject,...(brief.entityId?{entityId:brief.entityId}:{}),_depictionDependencies:[...brief.depictionDependencies,...selected.flatMap(r=>r.meta._depictionDependencies??[])],profileDependencies:brief.profileDependencies,...(selected.length?{referenceIds:selected.map(r=>r.meta.id)}:{})};
   db.prepare('INSERT INTO page_illustrations(book_id,revision,page_id,id,data,asset) VALUES(?,?,?,?,?,?) ON CONFLICT(book_id,revision,page_id) DO UPDATE SET id=excluded.id,data=excluded.data,asset=excluded.asset').run(bookId,revision,brief.entityId?`entity:${brief.entityId}:${image.id}`:job.pageId,image.id,JSON.stringify(image),result.asset);
   update({...running,status:'succeeded',updatedAt:createdAt,...(result.usage!==undefined?{usage:result.usage}:{})});
  });
 } catch { update({...running,status:'failed',updatedAt:now(),error:'Image generation failed. You can retry.'}); }
}

export function getEntityIllustrations(bookId:string,entityId:string,cutoff:number):IllustrationResponse {
 const book=getBook(bookId); if(!book) throw Error('Book not found');
 // Validate identity at the requested prefix before returning images or reference labels.
 entityBrief(book,entityId,cutoff);
 reconcileInterruptedJobs(bookId);
 const bound=effective(book,cutoff,book.paragraphCount);
 const rows=db.prepare("SELECT data FROM page_illustrations WHERE book_id=? AND revision=? AND json_extract(data,'$.entityId')=? ORDER BY rowid DESC").all(bookId,book.revision,entityId) as {data:string}[];
 const {visible:illustrations,readerHiddenImages,outsideBoundary}=imageList(rows.map(r=>parse<StoredIllustration>(r.data)),book,bound,bound);
 const visual=resolveVisualProfiles(book,bound,entityId);
 const compatible=eligibleReferences(book,bound,visual.subjects,visual.dependencies);
 const j=latestJob(bookId,book.revision,`entity:${entityId}`),job=j?parse<IllustrationJob>(j.data):undefined;
 return {configured:configured(),provider:'openai',model:IMAGE_MODEL,appliedProfiles:visual.profiles,automaticReferenceIds:automaticReferences(compatible).map(r=>r.id),eligibleReferenceIds:compatible.map(r=>r.id),illustration:illustrations[0]??null,illustrations,readerHiddenImages,hidden:outsideBoundary,references:listReferences(bookId,book.revision,bound).filter(r=>r.entityId===entityId).map(publicReference),...(job&&(job.availableThrough??0)<=bound?{job}:{})};
}

function referenceCompatible(ref:IllustrationReference,dependencies:VisualProfileDependency[]) {
 return dependencies.filter(d=>!d.kind||d.kind==='world'||d.entityId===ref.entityId).every(d=>ref.profileDependencies?.some(p=>p.id===d.id&&(d.automatic?p.referenceFingerprint===d.referenceFingerprint:p.version===d.version&&p.detailIds.length===d.detailIds.length&&d.detailIds.every(id=>p.detailIds.includes(id)))));
}
function eligibleReferences(book:BookDetail,point:number,subjects:string[],dependencies:VisualProfileDependency[]) {
 return listReferences(book.id,book.revision,point).filter(r=>referenceEligible(book,r,point,dependencies,{subjects}));
}
function automaticReferences(references:IllustrationReference[]) {
 const seen=new Set<string>();return references.filter(r=>{if(!r.entityId||seen.has(r.entityId))return false;seen.add(r.entityId);return true;}).slice(0,4);
}

function briefProfilesCurrent(book:BookDetail,brief:Brief) {
 if((brief._knowledgeKey??'')!==knowledgeKey(book,brief.availableThrough))return false;
 if(!depictionDependenciesCurrent(book,brief.depictionDependencies))return false;
 if(!profilesUnchanged(book.id,book.revision,brief.profileDependencies))return false;
 if(!brief.visualRequest)return true;
 const request=brief.visualRequest,current=resolveVisualProfiles(book,request.point,request.entityId,request.sceneText,request.locationProfileId).dependencies;
 return current.length===brief.profileDependencies.length&&current.every(d=>brief.profileDependencies.some(p=>p.id===d.id&&p.version===d.version));
}
