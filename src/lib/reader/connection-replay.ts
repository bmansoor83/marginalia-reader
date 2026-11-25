import type {Chapter, PeoplePlaceCard, StoryGraph} from '../contracts';

/** Only positions enter the itinerary. Each frame gets its own prefix projection. */
export function replayStops(graph:StoryGraph,cards:PeoplePlaceCard[],chapters:Chapter[],start:number,target:number,readThrough:number):number[] {
  if(start<0 || target<=start || target>readThrough) return [];
  const stops=new Set<number>([start,target]);
  const introduced=new Map<string,number>();
  const add=(p:number)=>{if(p>=start&&p<=target)stops.add(p)};
  for(const edge of graph.edges)for(const change of edge.history){
    if(change.availableThrough>target || !change.evidence.length || change.evidence.some(e=>e.position>change.availableThrough))continue;
    add(change.availableThrough);
    for(const id of [edge.a,edge.b])introduced.set(id,Math.min(introduced.get(id)??Infinity,change.availableThrough));
  }
  for(const card of cards)for(const fact of card.facts){
    if(fact.role==='alias' && (introduced.get(card.id)??Infinity)<=fact.availableThrough && fact.evidence.length && fact.evidence.every(e=>e.position<=fact.availableThrough))add(fact.availableThrough);
  }
  for(const chapter of chapters)add(chapter.end);
  return [...stops].sort((a,b)=>a-b);
}
