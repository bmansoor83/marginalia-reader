import {scenePronouns} from './scene-appearance';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {BookDetail,VisualProfile,VisualProfileDependency,VisualProfileDetail} from '../contracts';
import {getBook,libraryDatabase as db} from './storage';
import {getReaderContext} from './knowledge';
import {ontologyVisualProfiles,ontologyDependency,ontologyDependenciesCurrent} from './ontology-visual-profiles';
import {containsIllustrationLabel,neutralizeNarrativeContext,type NeutralNames} from '../illustrations/source';

db.exec(`CREATE TABLE IF NOT EXISTS visual_profiles(id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,revision INTEGER NOT NULL,data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS visual_profiles_book ON visual_profiles(book_id,revision);`);
const cutoffSchema=z.number().int().min(0);
const text=z.string().trim().min(1).max(1200);
const detailSchema=z.object({text,origin:z.enum(['reader-fact','source','artistic-choice']),availableThrough:cutoffSchema,validFrom:cutoffSchema.default(0),validUntil:cutoffSchema.optional(),evidence:z.array(z.object({position:z.number().int().positive(),quote:z.string().min(1).max(3000)})).max(8).default([])});
const actionSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('create'),kind:z.enum(['world','person','place','room','thing']),label:z.string().trim().min(1).max(100),entityId:z.string().max(200).optional(),parentId:z.string().optional(),availableThrough:cutoffSchema}),
 z.object({action:z.literal('addDetail'),id:z.string(),detail:detailSchema}),
 z.object({action:z.literal('removeDetail'),id:z.string(),detailId:z.string()}),
 z.object({action:z.literal('approve'),id:z.string(),approved:z.boolean()}),
 z.object({action:z.literal('setParent'),id:z.string(),parentId:z.string().nullable()}),
]);
function all(book:BookDetail):VisualProfile[]{return (db.prepare('SELECT data FROM visual_profiles WHERE book_id=? AND revision=? ORDER BY rowid').all(book.id,book.revision) as {data:string}[]).map(r=>JSON.parse(r.data));}
function eligibleProfile(p:VisualProfile,profiles:VisualProfile[],cutoff:number,path=new Set<string>()):boolean {
 if(p.availableThrough>cutoff||path.has(p.id))return false;
 if(!p.parentId)return true;
 path.add(p.id);const parent=profiles.find(q=>q.id===p.parentId);return Boolean(parent&&eligibleProfile(parent,profiles,cutoff,path));
}
function bound(book:BookDetail,cutoff:number){cutoffSchema.parse(cutoff);return Math.min(cutoff,book.progress.cutoff,book.paragraphCount);}
function detailVisible(d:VisualProfileDetail,cutoff:number){return d.availableThrough<=cutoff&&d.evidence.every(e=>e.position<=cutoff);}
export function getVisualProfiles(bookId:string,cutoff:number) {
 const book=getBook(bookId);if(!book)throw Error('Book not found');const cap=bound(book,cutoff),profiles=[...ontologyVisualProfiles(book,cap),...all(book)];
 const cards=getReaderContext(bookId,cap)?.peoplePlaces?.cards.filter(c=>['person','place','object'].includes(c.kind)).map(c=>({id:c.id,name:c.name,kind:c.kind}))??[];
 const approved=profiles.filter(p=>p.approved);
 return {cutoff:cap,locations:approved.filter(p=>['place','room'].includes(p.kind)&&eligibleProfile(p,approved,cap)).map(p=>({id:p.id,label:p.label})),profiles:profiles.filter(p=>eligibleProfile(p,profiles,cap)).map(p=>({...p,details:p.details.filter(d=>detailVisible(d,cap))})),cards};
}
export function changeVisualProfile(bookId:string,cutoff:number,input:unknown) {
 const action=actionSchema.parse(input);
 db.exec('BEGIN IMMEDIATE');try {
  const book=getBook(bookId);if(!book)throw Error('Book not found');const cap=bound(book,cutoff),profiles=all(book),stamp=new Date().toISOString();
  let profile:VisualProfile;
  if(action.action==='create') {
   if(action.availableThrough>cap)throw Error('The profile starts after your reading boundary.');
   if(profiles.length>=150)throw Error('This book has reached its visual profile limit.');
   let label=action.label;
   if(['person','place','thing'].includes(action.kind)) {
    const card=getReaderContext(bookId,action.availableThrough)?.peoplePlaces?.cards.find(c=>c.id===action.entityId);
    if(!card||(card.kind==='object'?'thing':card.kind)!==action.kind)throw Error('Choose a subject known at the profile boundary.');
    if(profiles.some(p=>p.entityId===card.id))throw Error('This subject already has a profile.');label=card.name;
   } else if(action.entityId)throw Error('World and room profiles do not use a subject ID.');
   if(action.kind==='world'&&profiles.some(p=>p.kind==='world'))throw Error('This book already has a world profile.');
   profile={id:randomUUID(),bookId,revision:book.revision,kind:action.kind,label,entityId:action.entityId,parentId:action.parentId,availableThrough:action.availableThrough,approved:false,version:1,details:[],createdAt:stamp,updatedAt:stamp};
  } else {
   const existing=profiles.find(p=>p.id===action.id);if(!existing||!eligibleProfile(existing,profiles,cap))throw Error('Profile not available at this reading boundary.');
   profile=structuredClone(existing);profile.version++;profile.updatedAt=stamp;
   if(action.action==='addDetail') {
    const d=action.detail;
    if(profile.details.length>=60||d.availableThrough<profile.availableThrough||d.availableThrough>cap||d.validFrom>cap||(d.validUntil!==undefined&&(d.validUntil<d.validFrom||d.validUntil>cap)))throw Error('Invalid detail boundaries.');
    if(d.origin==='source'&&(!d.evidence.length||d.evidence.some(e=>e.position>d.availableThrough||!book.paragraphs.find(p=>p.position===e.position)?.text.includes(e.quote))))throw Error('Source facts require exact eligible evidence.');
    if(d.origin!=='source'&&d.evidence.length)throw Error('Reader facts and artistic choices do not claim book evidence.');
    profile.details.push({...d,id:randomUUID()});profile.approved=false;
   } else if(action.action==='removeDetail') {
    const detail=profile.details.find(d=>d.id===action.detailId);if(!detail||!detailVisible(detail,cap))throw Error('Detail not available.');
    profile.details=profile.details.filter(d=>d.id!==action.detailId);profile.approved=false;
   } else if(action.action==='approve') {
    if(action.approved&&profile.details.some(d=>!detailVisible(d,cap)))throw Error('Review the complete profile at its reading boundary before approving.');
    profile.approved=action.approved;
   } else {profile.parentId=action.parentId??undefined;profile.approved=false;}
  }
  if(profile.parentId) {
   const parent=profiles.find(p=>p.id===profile.parentId);
   if(!parent||!eligibleProfile(parent,profiles,cap)||!['world','place','room'].includes(parent.kind)||profile.kind==='world')throw Error('Choose an eligible world, place or room parent.');
   let current:VisualProfile|undefined=parent;const visited=new Set([profile.id]);
   while(current){if(visited.has(current.id))throw Error('Profiles cannot inherit in a cycle.');visited.add(current.id);current=profiles.find(p=>p.id===current?.parentId);}
  }
  db.prepare('INSERT INTO visual_profiles(id,book_id,revision,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(profile.id,bookId,book.revision,JSON.stringify(profile));
  db.exec('COMMIT');return getVisualProfiles(bookId,cap);
 } catch(error){db.exec('ROLLBACK');throw error;}
}

/** Resolve identified subjects and the current source-established location. */
export function resolveVisualProfiles(book:BookDetail,point:number,entityId?:string,sceneText='',locationProfileId?:string) {
 const cap=bound(book,point),profiles=[...ontologyVisualProfiles(book,cap),...all(book)],approved=profiles.filter(p=>p.approved),visible=approved.filter(p=>eligibleProfile(p,approved,cap));
 const cards=getReaderContext(book.id,cap)?.peoplePlaces?.cards??[];
 const subjects=entityId?[entityId]:cards.filter(c=>c.kind!=='place'&&[c.name,...c.aliases].some(name=>containsIllustrationLabel(sceneText,name))).map(c=>c.id);
 const pronouns=entityId?[]:scenePronouns(book,cap,sceneText,cards);
 for(const person of pronouns)if(!subjects.includes(person.id))subjects.push(person.id);
 const chapter=book.chapters.find(c=>c.start<=point&&point<=c.end);
 const transitions=cards.flatMap(c=>c.facts.filter(f=>['scene-location','scene-exit'].includes(f.role)&&f.availableThrough<=cap&&(!chapter||f.availableThrough>=chapter.start)).map(f=>({card:c,fact:f}))).sort((a,b)=>b.fact.availableThrough-a.fact.availableThrough);
 const latest=transitions[0];
 const setting=latest&&!transitions.some(t=>t.fact.availableThrough===latest.fact.availableThrough&&t.card.id!==latest.card.id)?latest:undefined;
 if(!entityId&&!locationProfileId&&setting?.fact.role==='scene-location'&&!subjects.includes(setting.card.id))subjects.push(setting.card.id);
 const roots=visible.filter(p=>p.kind==='world'||(p.entityId&&subjects.includes(p.entityId)));
 if(!locationProfileId&&!entityId) {
  // An explicitly established scene setting can supply its approved visual profile.
  if(setting?.fact.role==='scene-location')locationProfileId=visible.find(p=>p.entityId===setting.card.id)?.id;
  // A room needs an unambiguous locative phrase, not merely a mention.
  const rooms=visible.filter(p=>p.kind==='room'&&containsIllustrationLabel(sceneText,p.label)&&new RegExp(`\\b(?:in|inside|into|within)\\s+(?:the\\s+)?${p.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?![\\p{L}\\p{N}])`,'iu').test(sceneText));
  if(rooms.length===1)locationProfileId=rooms[0].id;
 }
 if(locationProfileId){const location=visible.find(p=>p.id===locationProfileId&&['place','room'].includes(p.kind));if(!location)throw Error('The location profile is not eligible and approved.');roots.push(location);}
 const selected:VisualProfile[]=[];const visited=new Set<string>();
 function add(p:VisualProfile){if(visited.has(p.id))return;visited.add(p.id);if(p.parentId){const parent=visible.find(q=>q.id===p.parentId);if(!parent)return;add(parent);}selected.push(p);}
 roots.forEach(add);
 if(!entityId)for(const p of selected)if(p.entityId&&['place','room'].includes(p.kind)&&!subjects.includes(p.entityId))subjects.push(p.entityId);
 const applied=selected.map(p=>({...p,details:p.details.filter(d=>detailVisible(d,cap)&&d.validFrom<=point&&(d.validUntil===undefined||point<=d.validUntil))})).filter(p=>p.details.length);
 const dependencies:VisualProfileDependency[]=selected.map(p=>{const details=p.details.filter(d=>detailVisible(d,cap)&&d.validFrom<=point&&(d.validUntil===undefined||point<=d.validUntil));return p.automatic?ontologyDependency({...p,details},cap):{id:p.id,kind:p.kind,entityId:p.entityId,version:p.version,detailIds:details.map(d=>d.id),availableThrough:Math.max(p.availableThrough,...details.flatMap(d=>[d.availableThrough,d.validFrom]))};});
 return {profiles:applied,dependencies,subjects,pronouns,cards,roomEntityId:selected.find(p=>p.kind==='room')?.entityId,interior:selected.some(p=>p.kind==='room')};
}
export function visualProfilePrompt(book:BookDetail,profiles:VisualProfile[],names:NeutralNames) {
 const neutral=(s:string)=>neutralizeNarrativeContext(s,{title:book.title,author:book.author},Object.keys(names),names).text;
 return profiles.length?'\n\nVisual context from reviewed source claims and approved reader profiles. Current source state, including clothing and the room interior, overrides earlier context and conflicting reference details. Follow reader facts and source facts; artistic choices fill unspecified details only, with more specific profiles refining inherited artistic choices. Preserve scene-specific source details, uncertainty and disguises; never expose an unidentified person.\n'+profiles.map(p=>`${p.kind==='world'?'Shared world':`${p.kind} ${neutral(p.label)}`}:\n${p.details.map(d=>`- ${d.origin}: ${neutral(d.text)}`).join('\n')}`).join('\n'):'';
}
export function profilesUnchanged(bookId:string,revision:number,dependencies:VisualProfileDependency[]) {
 const book=getBook(bookId);if(!book||book.revision!==revision)return false;const profiles=all(book);
 return ontologyDependenciesCurrent(book,dependencies)&&dependencies.filter(d=>!d.automatic).every(d=>profiles.some(p=>p.id===d.id&&p.approved&&p.version===d.version&&d.availableThrough<=book.progress.cutoff));
}

/** Reader corrections are explicit knowledge at the current boundary; no authoring controls. */
export function correctVisualAppearance(bookId:string,cutoff:number,entityId:string,correction:string) {
 const value=text.parse(correction);
 db.exec('BEGIN IMMEDIATE');try {
 const book=getBook(bookId);if(!book)throw Error('Book not found');const cap=bound(book,cutoff);
 const card=getReaderContext(bookId,cap)?.peoplePlaces?.cards.find(c=>c.id===entityId&&['person','place','object'].includes(c.kind));if(!card)throw Error('Subject not available.');
 const existing=all(book).find(p=>p.entityId===entityId);
 if(existing&&(!eligibleProfile(existing,all(book),cap)||existing.details.some(d=>!detailVisible(d,cap))))throw Error('This appearance has later details. Return to your read mark to correct it.');
 if(existing&&!existing.approved&&existing.details.length)throw Error('This appearance has an unfinished correction.');
 const stamp=new Date().toISOString();
 const profile:VisualProfile=existing?structuredClone(existing):{id:randomUUID(),bookId,revision:book.revision,kind:card.kind==='object'?'thing':card.kind as 'person'|'place',label:card.name,entityId,availableThrough:cap,approved:true,version:0,details:[],createdAt:stamp,updatedAt:stamp};
 if(profile.details.length>=60)throw Error('Too many corrections for this appearance.');
 profile.details.push({id:randomUUID(),text:value,origin:'reader-fact',availableThrough:cap,validFrom:0,evidence:[]});profile.approved=true;profile.version++;profile.updatedAt=stamp;
 db.prepare('INSERT INTO visual_profiles(id,book_id,revision,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(profile.id,bookId,book.revision,JSON.stringify(profile));
 db.exec('COMMIT');return {ok:true};
 }catch(error){db.exec('ROLLBACK');throw error;}
}
