import {knownThrough} from '../reader/knowledge-window';
import type {BookDetail,ConnectionEvent,PeoplePlaceFact} from '../contracts';
import {projectPeoplePlaces,projectStoryGraph} from '../reader/story-projection';
import {projectGraphIdentities} from '../reader/graph-identities';
import {completedWorkflowChapters,preparedSource,activeEdits} from './chapter-workflow-store';
import {publishedGraphChapters,graphRefinement} from './chapter-graph';

// Resolve a displayed name using only what was known when its event was released.
// Earlier chapter edges must not acquire a later identity when another chapter is built.
export function builtGraph(book:BookDetail,limit:number,facts:PeoplePlaceFact[],curated:ConnectionEvent[],prepared=preparedSource(book,limit)){
 const {chapters,rows}=publishedGraphChapters(book,limit);
 const workflowChapters=completedWorkflowChapters(book);
 if(!chapters.size&&!workflowChapters.size&&!prepared.facts.length)return undefined;
 const ranges=book.chapters.filter(c=>chapters.has(c.id)||workflowChapters.has(c.id));
 const events=curated.filter(e=>knownThrough(e,limit)&&!ranges.some(c=>e.availableThrough>=c.start&&e.availableThrough<=c.end));
 const refinement=graphRefinement(book);
 if(refinement&&limit>=refinement.start){rows.push(...refinement.additions.filter(a=>knownThrough(a,limit)));rows.sort((a,b)=>a.availableThrough-b.availableThrough||a.evidence[0].position-b.evidence[0].position);}
 const introductions:PeoplePlaceFact[]=[];
 const generated=new Map<string,string>();
 const normalize=(s:string)=>s.trim().normalize('NFC').toLowerCase();
 let point=-1;
 let names=new Map<string,Set<string>>();
 for(const row of rows){
  if(row.availableThrough>limit||row.evidence.some(e=>e.position>row.availableThrough))continue;
  if(point!==row.availableThrough){
   point=row.availableThrough;names=new Map();
   for(const c of projectPeoplePlaces(facts,point).cards)for(const name of [c.name,...c.aliases]){
    const k=normalize(name),set=names.get(k)??new Set<string>();set.add(c.id);names.set(k,set);
   }
  }
  function endpoint(name:string){
   const n=normalize(name),existing=generated.get(n);if(existing)return existing;
   const known=names.get(n);if(known?.size===1)return [...known][0];
   const id='terra:'+n;
   generated.set(n,id);
   introductions.push({entityId:id,name,kind:'person',role:'introduction',text:name,availableThrough:row.availableThrough,evidence:row.evidence});
   return id;
  }
  const fromId=endpoint(row.actor),toId=endpoint(row.recipient);
  if(fromId!==toId)events.push({fromId,toId,label:row.label,text:row.text,availableThrough:row.availableThrough,evidence:row.evidence});
 }
 if(prepared.facts.length||activeEdits(book,limit).length||refinement&&limit>=refinement.start){
  const r=refinement&&limit>=refinement.start?refinement:undefined;
  const graphReplay={strictMentions:prepared.facts.length>0,edits:prepared.edits,events:[...events,...prepared.events].filter(e=>knownThrough(e,limit)),identities:r?.identities?.filter(l=>knownThrough(l,limit)),facts:[...facts,...introductions,...prepared.facts].filter(f=>knownThrough(f,limit)),identityFrom:r?.start??0,
   ...(r?.annotations?{annotations:r.annotations.filter(a=>knownThrough(a,limit))}:{}),
   ...(r?.participantKinds?{participantKinds:r.participantKinds.filter(a=>knownThrough(a,limit))}:{})};
  return {...projectGraphIdentities(graphReplay,limit),graphReplay};
 }
 const cards=projectPeoplePlaces([...facts,...introductions],limit).cards;
 const storyGraph=projectStoryGraph(events,cards,limit);
 const ids=new Set(storyGraph.nodes.map(n=>n.id));
 return {storyGraph,graphCards:cards.filter(c=>ids.has(c.id))};
}
