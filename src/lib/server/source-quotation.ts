import type {BookDetail,Evidence,KnowledgeFinding} from '../contracts';

/** A fragment can end at an abbreviation or omit a qualifier. Use the complete
 * cited paragraphs, never concatenate sentence fragments into new prose. */
export function sourceQuotation(book:BookDetail,citations:Evidence[],through:number) {
 if(!Number.isSafeInteger(through)||through<1||!citations.length)return null;
 const paragraphs=new Map<number,string>();
 for(const citation of citations){
  const p=book.paragraphs[citation.position-1];
  if(!Number.isSafeInteger(citation.position)||citation.position<1||citation.position>through||
   p?.position!==citation.position||!citation.quote.trim()||!p.text.includes(citation.quote))return null;
  paragraphs.set(p.position,p.text);
 }
 const evidence=[...paragraphs].sort(([a],[b])=>a-b).map(([position,quote])=>({position,quote}));
 // Labels preserve paragraph boundaries, including gaps, even where the UI
 // renders whitespace as ordinary prose. Do not add uncited paragraphs.
 const text=evidence.length===1?evidence[0].quote:evidence.map(e=>`Paragraph ${e.position}: ${e.quote}`).join('\n\n');
 return {text,evidence};
}

/** Shared by new preparation, saved review proposals and Keep source. Invalid
 * citations cannot become reader-approved source, even in an old saved finding.
 * IDs, structured fields, verdicts and release boundaries stay unchanged. */
export function sourceFinding(book:BookDetail,finding:KnowledgeFinding):KnowledgeFinding|null {
 const source=sourceQuotation(book,finding.evidence,finding.availableThrough);
 if(!source)return null;
 const facts=finding.proposal.facts.map(f=>{
  const quote=sourceQuotation(book,f.evidence,Math.min(f.availableThrough,finding.availableThrough));
  return quote?{...f,...quote}:null;
 });
 const events=finding.proposal.events.map(e=>{
  const quote=sourceQuotation(book,e.evidence,Math.min(e.availableThrough,finding.availableThrough));
  return quote?{...e,...quote,label:'source passage'}:null;
 });
 if(facts.some(f=>!f)||events.some(e=>!e))return null;
 return {...finding,evidence:source.evidence,proposal:{facts:facts.filter(f=>f!==null),events:events.filter(e=>e!==null)}};
}
