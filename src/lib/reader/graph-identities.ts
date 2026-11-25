import {knownThrough} from './knowledge-window';
import type {ConnectionEvent,PeoplePlaceFact,GraphEventAnnotation,GraphParticipantKind} from '../contracts';
import {projectPeoplePlaces,projectStoryGraph} from './story-projection';
import {applyKnowledgeEdits} from './knowledge-edits';
import {applyGraphAnnotations} from './graph-context';

export type GraphIdentityAssertion={fromId:string;toId:string;availableThrough:number;sourceThrough:number;evidence:Array<{position:number;quote:string}>};
export type GraphReplaySource={strictMentions?:boolean;edits?:import('../contracts').KnowledgeEdit[];events:ConnectionEvent[];facts:PeoplePlaceFact[];identityFrom:number;identities?:GraphIdentityAssertion[];annotations?:GraphEventAnnotation[];participantKinds?:GraphParticipantKind[]};
/** Only variants of a name already present in this prefix are equivalent. Never infer identity from a generic description. */
function keys(name:string){
 const exact=name.normalize('NFKC').replace(/\s+/g,' ').trim().toLocaleLowerCase();
 const article=exact.replace(/^the /,'');
 const out=[article];
 // A conventional address title may vary when the remaining proper name is unambiguous.
 const titled=name.trim().replace(/^the /i,'').match(/^(?:brother|sister|storemaster|sir|lady|mr\.?|mrs\.?|ms\.?|dr\.?)\s+(.+)$/i);
 if(titled&&/^[\p{Lu}]/u.test(titled[1]))out.push(titled[1].normalize('NFKC').toLocaleLowerCase());
 return out;
}
export function projectGraphIdentities(source:GraphReplaySource,cutoff:number){
 const {facts:visibleFacts,events}=applyGraphAnnotations(source,cutoff);
 const cards=projectPeoplePlaces(visibleFacts,cutoff).cards;
 if(cutoff<source.identityFrom)return {storyGraph:projectStoryGraph(events,cards,cutoff),graphCards:cards};
 const parent=new Map(cards.map(c=>[c.id,c.id]));
 const find=(id:string):string=>{const p=parent.get(id)!;return p===id?p:find(p)};
 const seeded=(id:string)=>!id.startsWith('terra:');
 const byKey=new Map<string,Set<string>>();
 for(const c of cards)for(const n of [c.name,...c.aliases])for(const nameKey of keys(n)){
  const k=c.kind+'\0'+nameKey;
  const ids=byKey.get(k)??new Set<string>();ids.add(c.id);byKey.set(k,ids);
 }
 for(const ids of source.strictMentions?[]:byKey.values()){
  const roots=[...new Set([...ids].map(find))];
  if(roots.length<2)continue;
  const authoritative=roots.filter(seeded);
  if(authoritative.length>1)continue; // Same name is not proof that two established people are one.
  const root=authoritative[0]??roots.sort((a,b)=>{
   const ca=cards.find(c=>c.id===a)!,cb=cards.find(c=>c.id===b)!;
   return ca.facts[0].availableThrough-cb.facts[0].availableThrough||a.localeCompare(b);
  })[0];
  for(const r of roots)parent.set(r,root);
 }
 // A semantic link is a separate positioned assertion, never an unpositioned name rewrite.
 for(const link of source.identities??[]){
  if(!knownThrough(link,cutoff)||!parent.has(link.fromId)||!parent.has(link.toId))continue;
  const a=find(link.fromId),b=find(link.toId);if(a===b)continue;
  if(cards.find(c=>c.id===a)?.kind!==cards.find(c=>c.id===b)?.kind)continue;
  if(seeded(a)&&seeded(b))continue;
  const root=seeded(a)?a:seeded(b)?b:a;parent.set(root===a?b:a,root);
 }
 const merged:PeoplePlaceFact[]=[];
 const groups=new Map<string,PeoplePlaceFact[]>();
 for(const f of visibleFacts){const id=find(f.entityId);if(!id)continue;const fs=groups.get(id)??[];fs.push({...f,entityId:id});groups.set(id,fs);}
 for(const fs of groups.values()){
  let introduced=false;
  for(const f of fs.sort((a,b)=>a.availableThrough-b.availableThrough)){
   if(f.role==='introduction'){
    merged.push({...f,role:introduced?'alternate-name':'introduction'});introduced=true;
   }else merged.push(f);
  }
 }
 
 const resolved=events.map(e=>({...e,fromId:find(e.fromId)??e.fromId,toId:find(e.toId)??e.toId})).filter(e=>e.fromId!==e.toId);
 const edited=applyKnowledgeEdits({facts:merged,events:resolved,edits:source.edits},cutoff);
 const resolvedCards=projectPeoplePlaces(edited.facts,cutoff).cards;
 const storyGraph=projectStoryGraph(edited.events,resolvedCards,cutoff),connected=new Set(storyGraph.nodes.map(n=>n.id));
 // Raw descriptions remain in graphReplay for rewind, not as duplicate public cards.
 return {storyGraph,graphCards:source.annotations&&!source.strictMentions?resolvedCards.filter(c=>connected.has(c.id)):resolvedCards,...(source.strictMentions||source.edits?.length?{peoplePlaces:{cards:resolvedCards.filter(c=>!c.id.startsWith('terra:')||source.strictMentions||connected.has(c.id))}}:{})};
}
