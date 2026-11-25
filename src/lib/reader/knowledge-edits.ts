import type {ConnectionEvent,KnowledgeEdit,PeoplePlaceFact} from '../contracts';
import {graphEventKey} from './graph-context';

/** Apply only amendments learned in this prefix. Original artifacts remain immutable. */
export function applyKnowledgeEdits(source:{facts:PeoplePlaceFact[];events:ConnectionEvent[];edits?:KnowledgeEdit[]},cutoff:number){
 let facts=source.facts.filter(f=>f.availableThrough<=cutoff),events=source.events.filter(e=>e.availableThrough<=cutoff);
 for(const edit of source.edits??[]){
  if(edit.availableThrough>cutoff)continue;
  if(edit.kind==='merge'){
   const target=facts.filter(f=>f.entityId===edit.targetId).at(-1);if(!target)continue;
   facts=facts.map(f=>f.entityId===edit.entityId?{...f,entityId:target.entityId,kind:target.kind,role:f.role==='introduction'?'alternate-name':f.role}:f);
   events=events.map(e=>({...e,fromId:e.fromId===edit.entityId?target.entityId:e.fromId,toId:e.toId===edit.entityId?target.entityId:e.toId})).filter(e=>e.fromId!==e.toId);
   facts.push({...target,role:'alias',availableThrough:edit.availableThrough});
  }else if(edit.kind==='entity'){
   const base=facts.find(f=>f.entityId===edit.entityId);if(!base)continue;
   if(edit.entityKind)facts=facts.map(f=>f.entityId===edit.entityId?{...f,kind:edit.entityKind!}:f);
   if(edit.name)facts.push({...base,name:edit.name,kind:edit.entityKind??base.kind,role:'alias',text:'Reader name: '+edit.name,availableThrough:edit.availableThrough});
  }else if(edit.kind==='event'||edit.kind==='split'){
   const event=events.find(e=>graphEventKey(e)===edit.eventKey);if(!event)continue;
   if(edit.kind==='split'){
    const base=facts.find(f=>f.entityId===edit.entityId);if(!base)continue;
    const id='reader:'+edit.id;
    facts.push({...base,entityId:id,name:edit.name!,role:'introduction',text:'Separated by reader',availableThrough:edit.availableThrough,evidence:event.evidence});
    events=events.map(e=>e===event?{...e,fromId:e.fromId===edit.entityId?id:e.fromId,toId:e.toId===edit.entityId?id:e.toId}:e);
   }else events=events.flatMap(e=>e!==event?[e]:edit.hidden?[]:[{...e,fromId:edit.fromId??e.fromId,toId:edit.toId??e.toId,label:edit.label??e.label,text:edit.text??e.text,context:edit.context??e.context}]);
  }
 }
 return {facts,events};
}
