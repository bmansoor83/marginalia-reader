import type {BookDetail,PeoplePlaceCard,PeoplePlaceFact} from '../contracts';
import {knownThrough} from '../reader/knowledge-window';

const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function supportedFact(book:BookDetail,fact:PeoplePlaceFact,cutoff:number) {
 return knownThrough(fact,cutoff)&&fact.evidence.every(e=>book.paragraphs[e.position-1]?.text.includes(e.quote));
}

function factContext(book:BookDetail,fact:PeoplePlaceFact) {
 return {
  role:fact.role,recordedText:fact.text.slice(0,300),availableThrough:fact.availableThrough,
  evidence:fact.evidence.slice(0,2).map(e=>({position:e.position,quote:e.quote.slice(0,700),excerpt:e.quote.length>700})),
  // An introduction's preceding paragraph can establish a picture, quotation,
  // or other embedded context absent from the isolated name-bearing sentence.
  precedingSource:fact.evidence.slice(0,1).flatMap(e=>{
   const p=book.paragraphs[e.position-2],anchor=book.paragraphs[e.position-1];
   return p&&p.chapterId===anchor.chapterId?[{position:p.position,quote:p.text.slice(-700),excerpt:p.text.length>700}]:[];
  }),
 };
}

/** Preserve the complete ID/label list. Spend a bounded evidence allowance on
 * participants mentioned by this window (or explicitly selected for review).
 * Missing context is explicit; names alone are never identity evidence. */
export function registryParticipants(book:BookDetail,cards:PeoplePlaceCard[],cutoff:number,focus:string[],budget=8000) {
 const participants=cards.map(c=>({id:c.id,name:c.name,aliases:c.aliases,kind:c.kind,identityContext:null as null|{introduction:ReturnType<typeof factContext>;latestAlias?:ReturnType<typeof factContext>}}));
 const text=' '+normalized(focus.join(' '))+' ';
 const ranked=cards.map((card,index)=>({card,index,score:focus.includes(card.id)?2:
  [card.name,...card.aliases].some(name=>normalized(name).length>1&&text.includes(' '+normalized(name)+' '))?1:0})).filter(c=>c.score).sort((a,b)=>b.score-a.score||a.index-b.index);
 let remaining=Math.max(0,Math.min(8000,budget));
 for(const {card,index} of ranked){
  const facts=card.facts.filter(f=>supportedFact(book,f,cutoff)).sort((a,b)=>a.availableThrough-b.availableThrough);
  const introduction=facts.find(f=>f.role==='introduction');if(!introduction)continue;
  const alias=facts.findLast(f=>f.role==='alias'||f.role==='alternate-name');
  const identityContext={introduction:factContext(book,introduction),...(alias?{latestAlias:factContext(book,alias)}:{})};
  const size=JSON.stringify(identityContext).length-4; // Replaces JSON null.
  if(size>remaining)continue;
  participants[index].identityContext=identityContext;remaining-=size;
 }
 return participants;
}

export const registryIdentityInstructions='Check each reused ID against its identityContext and the current source, not just matching names. A carved, painted, quoted, fictional or alluded-to figure is not a living participant merely because the names match. Only source-established identity permits reuse; keep a genuinely identical person across aliases, ages and recollections. If identityContext is absent or insufficient, do not assume identity. Source excerpts may be truncated, and recordedText is a prior interpretation rather than proof.';
