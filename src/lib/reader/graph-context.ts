import {knownThrough} from './knowledge-window';
import type {ConnectionEvent,NarrativeContext,PeoplePlaceFact,GraphEventAnnotation,GraphParticipantKind} from '../contracts';

/** References an exact saved occurrence, independent of any later identity projection. */
export function graphEventKey(event:ConnectionEvent){
 return event.id??JSON.stringify([event.fromId,event.toId,event.label,event.text,event.availableThrough,event.evidence.map(e=>[e.position,e.quote])]);
}

/** Resolve occurrences before the ordinary alias projection; never globally alias a description. */
export function applyGraphAnnotations(source:{events:ConnectionEvent[];facts:PeoplePlaceFact[];annotations?:GraphEventAnnotation[];participantKinds?:GraphParticipantKind[]},cutoff:number){
 const visibleFacts=source.facts.filter(f=>knownThrough(f,cutoff));
 const introduced=new Map<string,number>();
 for(const f of visibleFacts)if(f.role==='introduction')introduced.set(f.entityId,Math.min(introduced.get(f.entityId)??Infinity,f.availableThrough));
 const kinds=new Map<string,GraphParticipantKind>();
 for(const a of [...source.participantKinds??[]].sort((a,b)=>a.availableThrough-b.availableThrough))if(knownThrough(a,cutoff)&&(introduced.get(a.entityId)??Infinity)<=a.availableThrough)kinds.set(a.entityId,a);
 const facts=visibleFacts.map(f=>kinds.has(f.entityId)?{...f,kind:kinds.get(f.entityId)!.kind}:f);
 const annotations=new Map<string,GraphEventAnnotation>();
 for(const a of [...source.annotations??[]].sort((a,b)=>a.availableThrough-b.availableThrough)){
  if(!knownThrough(a,cutoff)||a.fromId===a.toId||(introduced.get(a.fromId)??Infinity)>a.availableThrough||(introduced.get(a.toId)??Infinity)>a.availableThrough)continue;
  annotations.set(a.eventKey,a);
 }
 const events=source.events.filter(e=>knownThrough(e,cutoff)).map(e=>{
  const a=annotations.get(graphEventKey(e));
  return a&&e.availableThrough<=a.availableThrough?{...e,fromId:a.fromId,toId:a.toId,...(a.context?{context:a.context}:{})}:e;
 });
 return {facts,events};
}

/** Keep ordinary current dialogue quiet; qualify past content without backdating the speech. */
export function narrativeContextLabel(context:NarrativeContext|undefined):string|null{
 if(!context)return null;
 if(context.mode==='dream')return context.time==='habitual'?'Recurring dream':'Dream';
 if(context.mode==='hypothetical')return 'Hypothetical';
 if(context.mode==='plan')return 'Plan';
 if(context.time==='earlier')return context.mode==='reported'?'Reported past event':context.mode==='recollection'?'Recalled past event':'Past event';
 if(context.time==='habitual')return 'Recurring';
 if(context.time==='future')return 'Future event';
 if(context.aboutTime==='earlier')return context.mode==='recollection'?'Recollection of the past':'About earlier events';
 if(context.aboutTime==='habitual')return 'About a routine';
 // Ordinary requests and promises already express their future content in the wording.
 // A future subject does not by itself establish a plan or an eventual outcome.
 if(context.time==='unknown')return 'Time unclear';
 return null;
}
