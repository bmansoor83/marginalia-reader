'use client';

import {knownThrough} from '@/lib/reader/knowledge-window';
import {useEffect,useLayoutEffect,useRef,type ReactNode} from 'react';
import {ArrowUpRight,Network,Pencil,Users,MapPin,Package,PawPrint,Quote,UserRound,X} from 'lucide-react';
import type {BookDetail,ContextSnapshot,Evidence,PeoplePlaceCard,PeoplePlaceFact} from '@/lib/contracts';
import {narrativeContextLabel} from '@/lib/reader/graph-context';

type Props={reviewAction?:ReactNode;onCorrect?:(id:string)=>void;renderIllustrations?:(card:PeoplePlaceCard)=>ReactNode;snap:ContextSnapshot;book:BookDetail;cutoff:number;position:number;selected:string;setSelected:(id:string)=>void;onClose:()=>void;onEvidence:(position:number)=>void;initialScrollTop?:number;onScrollPosition?:(p:number)=>void;onConnections?:(id:string)=>void;connectionIds?:string[]};

export function PeoplePlacesPanel({snap,book,cutoff,position,selected,setSelected,onClose,onEvidence,initialScrollTop=0,onScrollPosition,onConnections,connectionIds,renderIllustrations,onCorrect,reviewAction}:Props){
 const panel=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{if(panel.current)panel.current.scrollTop=initialScrollTop},[]);
 const cards=(snap.peoplePlaces?.cards||[]).map(card=>({...card,facts:card.facts.filter(fact=>knownThrough(fact,cutoff))})).filter(card=>card.facts.length>0);
 const active=cards.find(card=>card.id===selected);
 useEffect(()=>{if(selected&&!active)setSelected('')},[selected,active,setSelected]);
 useLayoutEffect(()=>{if(selected&&initialScrollTop===0)panel.current?.querySelector<HTMLElement>('[data-entity-detail]')?.scrollIntoView({block:'nearest'})},[selected]);
 const point=Math.min(position,cutoff);
 // Explicit exits clear a prior entry; mentions never establish the scene.
 const chapter=book.chapters.find(item=>item.start<=point&&item.end>=point);
 const settings=cards.flatMap(card=>card.facts.filter(fact=>(fact.role==='scene-location'||fact.role==='scene-exit')&&fact.availableThrough<=point&&chapter&&fact.availableThrough>=chapter.start).map(fact=>({card,fact})));
 const transition=settings.sort((a,b)=>b.fact.availableThrough-a.fact.availableThrough||(a.fact.role==='scene-location'?-1:1))[0];
 const latest=transition?.fact.role==='scene-location'?transition:undefined;
 const people=cards.filter(card=>card.kind==='person');
 const visited=cards.filter(card=>card.kind==='place'&&card.facts.some(fact=>fact.role==='scene-location'));
 const places=cards.filter(card=>card.kind==='place'&&!visited.some(place=>place.id===card.id)&&card.facts.some(fact=>fact.role==='mentioned-place'));
 function detail(card:PeoplePlaceCard){
  if(selected!==card.id)return null;
  const showConnections=onConnections&&connectionIds?.includes(card.id);
  return <section className="entity-detail" aria-label={`${card.name} details`} data-entity-detail={card.id}>
   <span className="entity-kind">{card.kind}</span><h3>{card.name}</h3>
   {(showConnections||onCorrect)&&<div className="entity-detail-actions">
    {showConnections&&<button className="button button-subtle" onClick={()=>onConnections(card.id)} aria-label={`Connections for ${card.name}`}><Network size={14} aria-hidden="true"/>Connections</button>}
    {onCorrect&&<button className="button button-subtle" onClick={()=>onCorrect(card.id)}><Pencil size={14} aria-hidden="true"/>Correct entry</button>}
   </div>}
   {['person','place','object'].includes(card.kind)&&renderIllustrations?.(card)} {card.facts.map(fact)}
  </section>;
 }
 const animals=cards.filter(card=>card.kind==='animal');
 const objects=cards.filter(card=>card.kind==='object');
 function cardList(title:string,items:PeoplePlaceCard[]){return items.length>0&&<section className="people-group" aria-label={title}><h3>{title}</h3><div className="people-cards">{items.map(card=><div key={card.id}><button data-entity-id={card.id} aria-pressed={selected===card.id} className={`people-card ${selected===card.id?'selected':''}`} onClick={()=>setSelected(selected===card.id?'':card.id)}>{card.kind==='group'?<Users size={16}/>:card.kind==='person'?<UserRound size={16}/>:card.kind==='object'?<Package size={15}/>:card.kind==='animal'?<PawPrint size={15}/>:<MapPin size={15}/>}<span><strong>{card.name}</strong>{card.aliases.length>0&&<small>Also {card.aliases.join(' · ')}</small>}</span><ArrowUpRight size={13}/></button>{detail(card)}</div>)}</div></section>}
 function support(evidence:Evidence[],key:string){return <div className="fact-support">{evidence.map((item,index)=><button key={`${item.position}:${index}`} className="evidence-quote" data-aid-trigger={`people:${key}:${item.position}:${index}`} data-evidence-position={item.position} aria-label={`Read paragraph ${item.position}: ${item.quote}`} onClick={()=>onEvidence(item.position)}><Quote size={12}/><span>“{item.quote}{book.paragraphs?.[item.position-1]?.text.trimEnd().endsWith(item.quote.trimEnd())===false?'…':''}”<small>Paragraph {item.position} <ArrowUpRight size={11}/></small></span></button>)}</div>}
 function fact(fact:PeoplePlaceFact,index:number){return <div className="people-fact" key={`${fact.availableThrough}:${index}`}><p>{fact.text}</p>{narrativeContextLabel(fact.context)&&<span className="connection-context">{narrativeContextLabel(fact.context)}</span>}{support(fact.evidence,`detail:${fact.entityId}:${index}`)}</div>}
 return <aside ref={panel} onScroll={event=>onScrollPosition?.(event.currentTarget.scrollTop)} className="context-panel people-places-panel" aria-label="People and places">
  <div className="panel-heading"><div><span className="eyebrow">KNOWN SO FAR</span><h2>People &amp; places</h2></div><button className="icon-button" onClick={onClose} aria-label="Close context"><X size={17}/></button></div>
  {reviewAction}
  <section className="current-setting" aria-label="Where the action is"><h3>Where the action is</h3>{latest?<><button className="setting-name" data-entity-id={latest.card.id} aria-pressed={selected===latest.card.id} onClick={()=>setSelected(selected===latest.card.id?'':latest.card.id)}>{latest.card.name}<ArrowUpRight size={13}/></button><p>{latest.fact.text}</p>{latest.fact.evidence.length>0&&<details className="setting-source"><summary>Source · Paragraph {latest.fact.evidence[0].position}</summary>{support(latest.fact.evidence,'setting:'+latest.card.id)}</details>}{detail(latest.card)}</>:<p>No confirmed setting at paragraph {point}.</p>}</section>
  {cards.length===0&&<p className="panel-empty">No people, places, animals or objects are ready through paragraph {cutoff}.</p>}
  {cardList('People',people)}
  {cardList('Groups',cards.filter(card=>card.kind==='group'))}
  {cardList('Places visited',visited.filter(card=>card.id!==latest?.card.id))}
  {cardList('Places mentioned',places)}
  {cardList('Animals',animals)}
  {cardList('Objects',objects)}
  <div className="context-foot">Available context ends at paragraph {book.storyAidsRange&&book.storyAidsRange.revision===book.revision?Math.min(cutoff,book.storyAidsRange.end):cutoff}. Setting follows your reading position.</div>
 </aside>;
}
