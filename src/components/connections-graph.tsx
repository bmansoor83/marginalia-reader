'use client';

import {useEffect,useId,useMemo,useState,useRef,useLayoutEffect} from 'react';
import Link from 'next/link';
import {ArrowLeft,ArrowRight,ArrowUpRight,LockKeyhole,MapPin,Package,Pause,PawPrint,Play,UserRound,Users} from 'lucide-react';
import type {BookDetail,ContextSnapshot,PeoplePlaceCard} from '@/lib/contracts';
import {replayStops} from '@/lib/reader/connection-replay';
import {projectGraphIdentities} from '@/lib/reader/graph-identities';
import {narrativeContextLabel} from '@/lib/reader/graph-context';
import {projectStoryGraph,projectPeoplePlaces} from '@/lib/reader/story-projection';

type Graph=NonNullable<ContextSnapshot['storyGraph']>;
type Edge=Graph['edges'][number];
type Props={initialViewState?:ConnectionViewState;onViewStateChange?:(s:ConnectionViewState,frame:number)=>void;onEntityDetails?:(id:string,frame?:number)=>void;detailEntityIds?:string[];replaySource?:ContextSnapshot['graphReplay'];graph:ContextSnapshot['storyGraph']|null|undefined;cards?:PeoplePlaceCard[];point:number;paragraphCount:number;readThrough:number;coverage?:{start:number;end:number};chapters:BookDetail['chapters'];onPointChange:(p:number)=>void;onEvidence:(p:number,frame?:number)=>void;selection:string;onSelect:(id:string)=>void;preview:boolean;readerHref?:string};
type Replay={target:number;cap:number;steps:number[];index:number;playing:boolean};
export type ConnectionViewState={point:number;cap:number;focus:string;page:number;start:number;run:Replay|null};
const pageSize=8;
const labelLines=(name:string)=>{
 const words=name.split(/\s+/),lines=[''];
 for(const word of words){if((lines[lines.length-1]+' '+word).trim().length>20&&lines.length<3)lines.push(word);else lines[lines.length-1]=(lines[lines.length-1]+' '+word).trim()}
 return lines;
};

function connectionLabelLines(label:string){
 const lines:string[]=[];
 let line='';
 for(const word of label.split(/\s+/)){
  if(line&&(line+' '+word).length>14){lines.push(line);line=word}
  else line=(line+' '+word).trim();
 }
 if(line)lines.push(line);
 return lines.slice(0,3).map((part,index)=>
  part.length>15?part.slice(0,14)+'…':index===2&&lines.length>3?part+'…':part);
}


/** Show a bounded neighborhood; every connection remains reachable by refocusing or paging. */
export function ConnectionsGraph({initialViewState,onViewStateChange,onEntityDetails,detailEntityIds,replaySource,graph:incoming,cards,point,paragraphCount,readThrough,coverage,chapters,onPointChange,onEvidence,selection,onSelect,preview,readerHref}:Props){
 const cap=Math.max(0,Math.min(paragraphCount,readThrough));
 const restored=useRef(initialViewState?.point===point&&initialViewState.cap===cap?initialViewState:undefined).current;
 const [focus,setFocus]=useState(restored?.focus??'');
 const [page,setPage]=useState(restored?.page??0);
 const [mapExpanded,setMapExpanded]=useState(false);
 const mapToggle=useRef<HTMLButtonElement>(null);
 const historyElement=useRef<HTMLElement>(null);
 const listTrigger=useRef<HTMLButtonElement|null>(null);
 useLayoutEffect(()=>{
  if(selection && listTrigger.current?.dataset.graphListEdge===selection){
   historyElement.current?.focus({preventScroll:true});
   historyElement.current?.scrollIntoView({block:'nearest'});
  }
 },[selection]);
 const [run,setRun]=useState<Replay|null>(restored?.run?{...restored.run,playing:false}:null);
 const marker=useId().replace(/:/g,'');
 const target=Math.max(0,Math.min(cap,point));
 const maxStart=Math.max(0,target-1);
 const [chosenStart,setChosenStart]=useState(()=>{
  if(restored)return restored.start;
  const chapter=chapters.find(ch=>ch.start<=target&&target<=ch.end);
  return Math.max(0,(chapter?.start??1)-1);
 });
 const start=Math.min(chosenStart,maxStart);
 const snapshot=target===point?incoming:null;
 const percent=(n:number)=>paragraphCount?n/paragraphCount*100:0;
 const replay=run&&run.target===target&&run.cap===cap&&target<=cap&&snapshot&&cards?run:null;
 const bounded=replay?replay.steps[replay.index]:target;
 const lastFrame=Boolean(replay&&replay.index===replay.steps.length-1);
 const chapterIndex=chapters.findIndex(ch=>ch.start<=target&&target<=ch.end);
 const replayBlock=cap===0?'unread':target===0?'at-start':chapterIndex<0?'outside-chapter':!snapshot?'loading':!cards?'unprepared':null;
 const canPlay=replayBlock===null;
 const replayHint=
  replayBlock==='unread'?'No pages reached yet. Open the book to start exploring connections.':
  replayBlock==='at-start'?`You’re before the first paragraph. Choose a paragraph from 1 to ${cap} to replay.`:
  replayBlock==='outside-chapter'?'Choose a paragraph inside a chapter to replay.':
  replayBlock==='loading'?`Loading connections for paragraph ${target}…`:
  replayBlock==='unprepared'?'Replay history is unavailable for this book.':null;
 const events=useMemo(()=>snapshot?.edges.flatMap(edge=>edge.history)??[],[snapshot]);
 const graph=useMemo(()=>replay&&cards?(replaySource?projectGraphIdentities(replaySource,bounded).storyGraph:projectStoryGraph(events,cards,bounded)):snapshot,[Boolean(replay),events,cards,bounded,snapshot,replaySource]);
 const lastPoint=useRef({point,cap});
 useEffect(()=>{
  if(lastPoint.current.point===point&&lastPoint.current.cap===cap)return;
  lastPoint.current={point,cap};
  setRun(null);
  setChosenStart(previous=>Math.min(previous,maxStart));
 },[point,cap,maxStart]);
 useLayoutEffect(()=>{onViewStateChange?.({point,cap,focus,page,start,run:run?{...run,playing:false}:null},bounded)},[point,cap,focus,page,start,run,bounded,onViewStateChange]);
 useEffect(()=>{
  if(!replay?.playing)return;
  const pause=()=>setRun(prev=>prev?{...prev,playing:false}:null);
  const hidden=()=>{if(document.hidden)pause()};
  const timer=window.setTimeout(()=>setRun(prev=>{
   if(prev!==replay)return prev;
   const index=Math.min(prev.index+1,prev.steps.length-1);
   return {...prev,index,playing:!document.hidden&&index<prev.steps.length-1};
  }),1400);
  document.addEventListener('visibilitychange',hidden);
  return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',hidden)};
 },[replay]);
 function playPause(){
  if(replay&&!lastFrame){setRun({...replay,playing:!replay.playing});return}
  if(!canPlay||!snapshot||!cards)return;
  const rawCards=replaySource?projectPeoplePlaces(replaySource.facts,target).cards:cards;
  const itinerary=replaySource?projectStoryGraph(replaySource.events,rawCards,target):snapshot;
  const steps=[...new Set([...replayStops(itinerary,rawCards,chapters,start,target,cap),...(replaySource?.edits??[]).filter(e=>e.availableThrough>=start&&e.availableThrough<=target).map(e=>e.availableThrough),...(replaySource?.annotations??[]).filter(e=>e.availableThrough>=start&&e.availableThrough<=target).map(e=>e.availableThrough),...(replaySource?.participantKinds??[]).filter(e=>e.availableThrough>=start&&e.availableThrough<=target).map(e=>e.availableThrough),...(replaySource?.identities??[]).filter(l=>l.availableThrough>=start&&l.availableThrough<=target&&l.sourceThrough<=l.availableThrough).map(l=>l.availableThrough)])].sort((a,b)=>a-b);
  if(steps.length)setRun({target,cap,steps,index:0,playing:true});
 }
 function seek(p:number){if(p<0||p>cap)return;setRun(null);onPointChange(p)}
 function inspect(id:string){if(replay?.playing)setRun({...replay,playing:false});onSelect(id)}
 const nodes=graph?.nodes||[];
 const ids=new Set(nodes.map(node=>node.id));
 const edges=(graph?.edges||[])
  .map(edge=>({...edge,history:edge.history.filter(change=>
   change.availableThrough<=bounded&&change.evidence.length>0&&
   change.evidence.every(item=>item.position<=bounded))}))
  .filter(edge=>ids.has(edge.a)&&ids.has(edge.b)&&edge.history.length>0);
 const degree=(id:string)=>edges.filter(edge=>edge.a===id||edge.b===id).length;
 const people=nodes.filter(node=>node.kind==='person'&&degree(node.id)>0);
 const preferred=replay?(people[0]??nodes[0]):[...(people.length?people:nodes)].sort((a,b)=>degree(b.id)-degree(a.id))[0];
 const selected=edges.find(edge=>edge.id===selection);
 const candidate=nodes.find(node=>node.id===focus)||preferred;
 const center=selected&&candidate&&selected.a!==candidate.id&&selected.b!==candidate.id?nodes.find(node=>node.id===selected.a):candidate;
 const neighborIsPerson=(edge:Edge)=>nodes.find(node=>node.id===(edge.a===center?.id?edge.b:edge.a))?.kind==='person';
 // Stable sorting keeps source order within the people and other-neighbor groups.
 const neighbors=center?edges.filter(edge=>edge.a===center.id||edge.b===center.id)
  .sort((a,b)=>replay?0:Number(neighborIsPerson(b))-Number(neighborIsPerson(a))):[];
 const selectedIndex=neighbors.findIndex(edge=>edge.id===selection);
 const currentPage=selectedIndex>=0?Math.floor(selectedIndex/pageSize):Math.min(page,Math.max(0,Math.ceil(neighbors.length/pageSize)-1));
 const visibleEdges=neighbors.slice(currentPage*pageSize,(currentPage+1)*pageSize);
 const numbered=chapters.some(c=>/^chapter\s+\d+\b/i.test(c.title));
 const numberOf=(c:BookDetail['chapters'][number],i:number)=>Number(/^chapter\s+(\d+)\b/i.exec(c.title)?.[1]??(numbered?0:i+1));
 function timelineTitle(chapter:BookDetail['chapters'][number],index:number){
  const number=numberOf(chapter,index);
  if(chapter.title && chapter.end<=bounded)return chapter.title;
  const structural=chapter.title?.match(/^(?:chapter|stave|part|book|act|scene|section|canto)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b\.?/i);
  return structural?.[0] || 'Chapter '+number;
 }
 const stops=chapters.map((chapter,index)=>({end:chapter.end,number:numberOf(chapter,index),title:timelineTitle(chapter,index)})).filter(c=>c.number>0).filter(chapter=>chapter.end>0&&chapter.end<=paragraphCount);
 const named=(id:string)=>nodes.find(node=>node.id===id)?.name||'';
 const changes=replay?edges.flatMap(edge=>edge.history.filter(e=>e.availableThrough===bounded).map(change=>({edge:edge.id,change}))):[];
 const renames=replay?cards?.filter(c=>ids.has(c.id)&&c.facts.some(f=>f.role==='alias'&&f.availableThrough===bounded&&f.evidence.length&&f.evidence.every(e=>e.position<=bounded))):[];
 const ci=chapters.findIndex(ch=>ch.start<=bounded&&bounded<=ch.end);
 const currentChapter=ci<0?'':timelineTitle(chapters[ci],ci);
 const playLabel=replay&&!lastFrame?(replay.playing?'Pause replay':'Resume replay'):'Replay';
 useEffect(()=>{
  if(!replay&&graph&&selection&&!edges.some(edge=>edge.id===selection))onSelect('');
 },[graph,selection,bounded,replay]);
 function refocus(id:string){setFocus(id);setPage(0);inspect('')}
 const locations=new Map<string,{x:number;y:number}>();
 if(center)locations.set(center.id,{x:420,y:270});
 visibleEdges.forEach((edge,index)=>{
  const angle=-Math.PI/2+(replay?[0,4,2,6,1,5,3,7][index]/8:index/visibleEdges.length)*Math.PI*2;
  locations.set(edge.a===center?.id?edge.b:edge.a,{x:420+Math.sin(angle)*320,y:270+Math.cos(angle)*205});
 });
 function edgeLine(edge:Edge){
  const change=edge.history[edge.history.length-1];
  const from=locations.get(change.fromId),to=locations.get(change.toId);
  if(!from||!to)return null;
  const dx=to.x-from.x,dy=to.y-from.y;
  const clip=(x:number,y:number)=>1/Math.max(Math.abs(x)/88,Math.abs(y)/37);
  const inset=clip(dx,dy),end=clip(dx,dy);
  const x1=from.x+dx*inset,y1=from.y+dy*inset,x2=to.x-dx*end,y2=to.y-dy*end;
  const x=(x1+x2)/2,y=(y1+y2)/2;
  const lines=connectionLabelLines(change.label);
  const labelHeight=lines.length*14+12;
  return <g key={edge.id} data-graph-edge={edge.id} className={`connection-link ${selection===edge.id?'is-selected':''} ${replay&&change.availableThrough===bounded?'just-changed':''}`} role="button" tabIndex={0} aria-label={`${named(change.fromId)} → ${named(change.toId)}: ${change.label}. Show relationship history`} aria-pressed={selection===edge.id} onClick={()=>inspect(edge.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();inspect(edge.id)}}}>
   <line className="connection-line" x1={x1} y1={y1} x2={x2} y2={y2} markerEnd={`url(#${marker})`}/><line className="connection-hit" x1={x1} y1={y1} x2={x2} y2={y2}/>
   <rect className="connection-label-bg" x={x-58} y={y-labelHeight/2} width={116} height={labelHeight} rx={8}/>
   <text className="connection-label" textAnchor="middle">{lines.map((line,index)=><tspan key={index} x={x} y={y-(lines.length-1)*7+4+index*14}>{line}</tspan>)}</text>
  </g>;
 }
 return <section className="connections-graph" aria-label="Story connections" data-graph-point={bounded} data-replay-state={!replay?'idle':lastFrame?'finished':replay.playing?'playing':'paused'}>
  <header className="connections-heading"><h1>Story connections</h1>{coverage&&<small>Prepared through paragraph {coverage.end}</small>}</header>
  <div className="connection-timeline">
   <div className="replay-toolbar"><label htmlFor={`${marker}-timeline`}>{currentChapter?`${currentChapter} · `:''}Paragraph <output>{bounded}</output></label>
    <button type="button" className="replay-button" disabled={!canPlay} aria-describedby={`${marker}-replay-hint`} onClick={playPause}>{replay?.playing?<Pause size={15}/>:<Play size={15}/>} {playLabel}</button>
   </div>
   <p className="replay-hint"><span id={`${marker}-replay-hint`}>{replayHint??<span className="replay-bounds">
     <span><i className="replay-key-start" aria-hidden="true"/>From {start===0?'start of book':start}</span>
     <span><i className="replay-key-end" aria-hidden="true"/>To {target}</span>
     <span>Marked through {readThrough}</span>
    </span>}</span>
    {replayBlock==='at-start'&&<button type="button" onClick={()=>seek(cap)}>Go to paragraph {cap}</button>}
    {replayBlock==='unread'&&preview&&readerHref&&<Link href={readerHref}>Open book</Link>}
   </p>
   <div className="connection-timeline-range"><button className="icon-button" aria-label="Previous paragraph" disabled={bounded===0} onClick={()=>seek(bounded-1)}><ArrowLeft size={16}/></button>
    <div className="connection-track"><div className="connection-rail">
     <div aria-hidden="true" className="connection-readable" style={{width:`${percent(cap)}%`}}/>
     <div aria-hidden="true" className="connection-played" style={{left:`${percent(start)}%`,width:`${percent(target-start)}%`}}/>
     {cap<paragraphCount&&<div className="connection-locked" style={{left:`${percent(cap)}%`}} aria-hidden="true" title={`Unread · locked after paragraph ${cap}`}><LockKeyhole size={12}/></div>}
     <input className="replay-start-slider" type="range" min={0} max={maxStart} step={1} value={start} disabled={maxStart===0}
      style={{width:`calc(${percent(maxStart)}% + 32px)`}} aria-label="Replay start" aria-valuetext={start===0?'Start of book':`Paragraph ${start}`}
      onChange={event=>{setRun(null);setChosenStart(Number(event.target.value))}}/>
     <span aria-hidden="true" className="replay-start-marker" style={{left:`${percent(start)}%`}}/>
     <input id={`${marker}-timeline`} className="replay-end-slider" type="range" min={0} max={cap} step={1} value={target} disabled={cap===0}
      style={{width:`calc(${percent(cap)}% + 16px)`}} aria-label="Replay end" aria-valuetext={`Paragraph ${target}, marked read through ${cap}`} onChange={event=>seek(Number(event.target.value))}/>
     {replay&&!lastFrame&&<span aria-hidden="true" className="replay-playhead" style={{left:`${percent(bounded)}%`}}/>}
    </div>
     <div className={stops.length>10?'connection-markers many-chapters':'connection-markers'} role="group" aria-label="Chapter ends">{stops.map(chapter=><button key={chapter.number} style={{left:`${percent(chapter.end)}%`}} disabled={chapter.end>cap} onClick={()=>seek(chapter.end)} aria-label={`${chapter.title || 'Chapter '+chapter.number} end, paragraph ${chapter.end}${chapter.end>cap?', unread':''}`} title={`End of ${chapter.title || 'chapter '+chapter.number} · paragraph ${chapter.end}${chapter.end>cap?' · unread':''}`}>{/^stave\b/i.test(chapter.title) ? 'St.' : /^chapter\b/i.test(chapter.title) ? 'Ch.' : '§'} {chapter.number}</button>)}</div>
    </div>
    <button className="icon-button" aria-label="Next paragraph" disabled={bounded>=cap} onClick={()=>seek(bounded+1)}><ArrowRight size={16}/></button></div>
   {replay&&<div className="replay-caption" aria-live={replay.playing?'off':'polite'}><small>{lastFrame?`Replay complete · paragraph ${target}`:`${replay.playing?'Replaying':'Paused'} to paragraph ${target}`}</small>
    {changes.map(({edge,change},i)=><button key={i} onClick={()=>inspect(edge)}>{change.text}<ArrowUpRight size={12}/></button>)}
    {renames?.map(c=><span key={c.id}>Now known as {named(c.id)}.</span>)}
   </div>}
  </div>
  {!graph?<div className="connections-empty" role="status">Loading connections…</div>:nodes.length===0||edges.length===0?<div className="connections-empty">No connections are known at this paragraph.</div>:<>
   <div className="connection-navigation"><label>Center connections on <select aria-label="Center connections on" value={center?.id||''} onChange={event=>refocus(event.target.value)}>{nodes.filter(node=>degree(node.id)>0).map(node=><option key={node.id} value={node.id}>{node.name}</option>)}</select></label>{center?.kind==='group'&&<span className="connection-context"><Users size={13}/> Group</span>}{center&&onEntityDetails&&detailEntityIds?.includes(center.id)&&<button className="icon-button" onClick={()=>{if(replay?.playing)setRun({...replay,playing:false});onEntityDetails(center.id,bounded)}} aria-label={`About ${center.name}`} title={`Open ${center.name} in People & places`}><>{center.kind==='group'?<Users size={16}/>:<UserRound size={16}/>}</><ArrowUpRight size={12}/></button>}{neighbors.length>pageSize&&<div className="connection-paging"><button className="icon-button" aria-label="Previous connections" disabled={currentPage===0} onClick={()=>{inspect('');setPage(currentPage-1)}}><ArrowLeft size={15}/></button><span>{currentPage*pageSize+1}–{Math.min(neighbors.length,(currentPage+1)*pageSize)} of {neighbors.length}</span><button className="icon-button" aria-label="More connections" disabled={(currentPage+1)*pageSize>=neighbors.length} onClick={()=>{inspect('');setPage(currentPage+1)}}><ArrowRight size={15}/></button></div>}</div>
   <ul className="connection-text-list" aria-label="Visible connections">
    {visibleEdges.map(edge=>{
     const latest=edge.history[edge.history.length-1];
     return <li key={edge.id}><button data-graph-list-edge={edge.id} aria-pressed={selection===edge.id} onClick={event=>{
       listTrigger.current=mapToggle.current?.getClientRects().length ? event.currentTarget : null;
       inspect(edge.id);
      }}>
      <span>{latest.text || latest.evidence[0]?.quote || latest.label}</span><small>{named(latest.fromId)} · {named(latest.toId)} · View sources</small>
     </button></li>;
    })}
   </ul>
   <button ref={mapToggle} className="phone-graph-toggle" aria-expanded={mapExpanded} aria-controls="relationship-map" onClick={()=>setMapExpanded(open=>!open)}>{mapExpanded?'Hide map':'Show full map'}</button>
   <div className={`connection-workspace ${selected?'has-detail':''}`}>
    <div id="relationship-map" className={`connection-map ${mapExpanded?'map-expanded':''}`}><svg viewBox="0 0 840 540" role="group" aria-label={`Connections around ${center?.name}`}><defs><marker id={marker} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor"/></marker></defs>
     {visibleEdges.map(edgeLine)}
     {[...locations].map(([id,{x,y}])=>{const node=nodes.find(item=>item.id===id)!;const lines=labelLines(node.name);const Icon=node.kind==='group'?Users:node.kind==='person'?UserRound:node.kind==='animal'?PawPrint:node.kind==='object'?Package:MapPin;return <g key={id} transform={`translate(${x},${y})`} data-graph-node={id} data-kind={node.kind} className={`connection-node ${id===center?.id?'is-center':''}`} role="button" tabIndex={0} aria-label={`Center connections on ${node.name}${node.kind==='group'?', group':''}`} onClick={()=>refocus(id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();refocus(id)}}}><rect x={-86} y={-36} width={172} height={72} rx={14}/><Icon x={-7} y={-27} size={14}/><text textAnchor="middle">{lines.map((line,index)=><tspan key={index} x="0" y={lines.length===1?12:index*14+1}>{line}</tspan>)}</text></g>})}
    </svg><p className="connection-map-hint">Choose a name to center the map. Choose a link for its history.</p></div>
    {selected?<aside ref={historyElement} tabIndex={-1} className="connection-detail" data-graph-detail={selected.id} aria-label="Relationship history"><header><h2>{named(selected.a)} <span>&amp;</span> {named(selected.b)}</h2><button className="icon-button" aria-label="Close relationship history" onClick={()=>{inspect('');listTrigger.current?.focus();listTrigger.current=null;}}>×</button></header><ol>{[...selected.history].reverse().map((change,index)=><li key={`${change.availableThrough}:${index}`} data-graph-history-position={change.availableThrough} data-story-time={change.context?.time} data-story-mode={change.context?.mode} data-graph-current={index===0}><div className="connection-change-meta"><strong>{index===0?'Latest':'Earlier'}</strong><span>Paragraph {change.availableThrough}</span></div><h3>{named(change.fromId)} <span>→</span> {named(change.toId)}</h3><strong>{change.label}</strong>{narrativeContextLabel(change.context)&&<span className="connection-context" title="Story context; this entry becomes known at the paragraph shown above.">{narrativeContextLabel(change.context)}</span>}<p>{change.text}</p>{change.evidence.map((evidence,evidenceIndex)=><button className="evidence-quote" data-aid-trigger={`graph:${selected.id}:${change.availableThrough}:${index}:${evidenceIndex}`} key={`${evidence.position}:${evidenceIndex}`} data-graph-evidence={evidence.position} aria-label={`Read paragraph ${evidence.position}: ${evidence.quote}`} onClick={()=>onEvidence(evidence.position,replay?bounded:undefined)}><span>“{evidence.quote}”<small>Paragraph {evidence.position}<ArrowUpRight size={11}/></small></span></button>)}</li>)}</ol></aside>:null}
   </div>
  </>}
 </section>;
}
