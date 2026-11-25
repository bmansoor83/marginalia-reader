import {createHash} from 'node:crypto';
import type {BookDetail,Claim,VisualProfile,VisualProfileDependency,VisualProfileDetail} from '../contracts';
import {getReaderContext} from './knowledge';
import {containsIllustrationLabel} from '../illustrations/source';
import {visualAssertionSchema,visualSubject} from './visual-assertion';
export const visualFingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize=(text:string)=>text.normalize('NFKC').trim().toLowerCase();
/** Read-only projection of reviewed ontology claims. No profile editor, paid call or image approval. */
export function ontologyVisualProfiles(book:BookDetail,point:number):VisualProfile[]{
 const cap=Math.min(point,book.progress.cutoff),snapshot=getReaderContext(book.id,cap);if(!snapshot)return [];
 const cards=snapshot.peoplePlaces?.cards??[],scene=book.paragraphs.find(p=>p.position===cap)?.sceneId;
 const unique=new Map(snapshot.claims.map(c=>[c.id,c]));
 const roomEntries:Array<{destination:string;parent:string;through:number}>=[];
 const records=[...unique.values()].flatMap(claim=>{
  const parsed=visualAssertionSchema.safeParse(claim.visual);if(!parsed.success)return [];
  const visual=parsed.data;
  if(claim.availableThrough>cap||claim.attribution.toLowerCase()!=='narrator'||visual.context.mode!=='narrated'||!['current','timeless'].includes(visual.context.time)||!claim.evidence.length||claim.evidence.some(e=>e.position>cap||e.position>claim.availableThrough||!book.paragraphs.find(p=>p.position===e.position)?.text.includes(e.quote)))return [];
  if(visual.continuity==='scene'&&claim.evidence.some(e=>book.paragraphs.find(p=>p.position===e.position)?.sceneId!==scene))return [];
  if(visual.category==='setting'){
   if(['event','location','assertion'].includes(claim.kind)&&visual.slot==='enter'&&claim.objectKind==='place'&&visual.parent&&normalize(claim.object)===normalize(visual.value)){
    // The extractor can retain the full locative phrase as the destination.
    // Accept its parent only if the cited passage actually contains the phrase.
    const destination=normalize(claim.object).replace(/^the\s+/,'');
    if(claim.evidence.some(e=>containsIllustrationLabel(e.quote,destination)))roomEntries.push({destination,parent:visual.parent,through:claim.availableThrough});
   }
   return [];
  }
  if(!['assertion','location'].includes(claim.kind))return [];
  const matches=cards.filter(c=>[c.name,...c.aliases].some(n=>normalize(n)===normalize(visualSubject(claim))));
  const card=matches.length===1?matches[0]:undefined;
  if(visual.category!=='world'&&(!card||!['person','place','object'].includes(card.kind)))return [];
  if(card&&((['appearance','clothing'].includes(visual.category)&&card.kind!=='person')||(['place','room'].includes(visual.category)&&card.kind!=='place')||(visual.category==='thing'&&card.kind!=='object')))return [];
  return [{claim,visual,card}];
 });
 const groups=new Map<string,typeof records>();
 for(const r of records){const id=r.visual.category==='world'?'world':r.card!.id;groups.set(id,[...(groups.get(id)??[]),r]);}
 const stamp=book.createdAt,profiles:VisualProfile[]=[];
 for(const [entityId,rows] of groups){
  const kinds=new Set(rows.map(r=>r.visual.category));
  // A room is a place. Generic facts about its lighting or materials do
  // not cancel a more specific room description for the same card.
  const kind=entityId==='world'?'world':kinds.has('room')?'room':rows[0].card!.kind==='person'?'person':rows[0].card!.kind==='object'?'thing':'place';
  const latest=new Map<string,typeof records>();
  for(const r of rows){const slot=r.visual.category+':'+normalize(r.visual.slot),previous=latest.get(slot);if(!previous||previous[0].claim.availableThrough<r.claim.availableThrough)latest.set(slot,[r]);else if(previous[0].claim.availableThrough===r.claim.availableThrough)previous.push(r);}
  const selected=[...latest.values()].flatMap(values=>new Set(values.map(r=>r.visual.value)).size===1?[values[0]]:[]);
  const details:VisualProfileDetail[]=selected.map(({claim,visual})=>({id:'claim:'+claim.id,claimId:claim.id,text:visual.value,scope:visual.category==='clothing'||visual.continuity==='scene'?'context':'identity',origin:'source',availableThrough:claim.availableThrough,validFrom:claim.availableThrough,evidence:claim.evidence}));
  if(!details.length)continue;
  // A detail may name its own room. Only a distinct, unambiguous
  // containing place can supply inherited details or an exterior reference.
  const parents=new Set<string>();
  let unresolvedParent=false;
  function addParent(name:string){
   const label=normalize(name);
   const matches=cards.filter(c=>c.kind==='place'&&[c.name,...c.aliases].some(n=>normalize(n)===label));
   if(matches.length!==1)unresolvedParent=true;
   else if(matches[0].id!==entityId)parents.add(matches[0].id);
  }
  let entryThrough=0;
  if(kind==='room'){
   for(const {visual} of selected)if(visual.parent)addParent(visual.parent);
   const room=rows[0].card!;
   for(const entry of roomEntries){
    const parts=entry.destination.match(/^(.+)\s+(?:in|inside|within)\s+(.+)$/u);
    if(!parts||parts[2].replace(/^the\s+/,'')!==normalize(entry.parent).replace(/^the\s+/,''))continue;
    const destinations=cards.filter(c=>c.kind==='place'&&[c.name,...c.aliases].some(n=>normalize(n).replace(/^the\s+/,'')===parts[1]));
    if(destinations.length===1&&destinations[0].id===room.id){addParent(entry.parent);entryThrough=Math.max(entryThrough,entry.through);}
   }
  }
  const parentId=!unresolvedParent&&parents.size===1?'ontology:'+Array.from(parents)[0]:undefined;
  profiles.push({id:'ontology:'+entityId,automatic:true,bookId:book.id,revision:book.revision,kind,label:entityId==='world'?'Source setting':rows[0].card!.name,...(entityId==='world'?{}:{entityId}),...(parentId?{parentId}:{}),availableThrough:Math.max(parentId?entryThrough:0,Math.min(...details.map(d=>d.availableThrough))),approved:true,version:1,details,createdAt:stamp,updatedAt:stamp});
 }
 // A room still stands on its own if the parent has no visual description yet.
 return profiles.map(p=>p.parentId&&!profiles.some(q=>q.id===p.parentId)?{...p,parentId:undefined}:p);
}
export function ontologyDependency(profile:VisualProfile,point:number):VisualProfileDependency {
 const stable=profile.details.filter(d=>d.scope!=='context');
 return {id:profile.id,automatic:true,kind:profile.kind,entityId:profile.entityId,version:1,at:point,detailIds:profile.details.map(d=>d.id),availableThrough:Math.max(profile.availableThrough,...profile.details.map(d=>d.availableThrough)),fingerprint:visualFingerprint(profile),referenceFingerprint:visualFingerprint([profile.id,profile.parentId,stable])};
}
export function ontologyDependenciesCurrent(book:BookDetail,dependencies:VisualProfileDependency[]){
 return dependencies.filter(d=>d.automatic).every(d=>{if(d.availableThrough>book.progress.cutoff)return false;const current=ontologyVisualProfiles(book,d.at??d.availableThrough).find(p=>p.id===d.id);return Boolean(current&&ontologyDependency(current,d.at??d.availableThrough).fingerprint===d.fingerprint);});
}
