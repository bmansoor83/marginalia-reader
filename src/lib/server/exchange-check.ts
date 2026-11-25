// Narrow English evidence gate. Patterns nominate observable acts; a reader of
// the prefix must independently attest the act, its direction and its item.
import {z} from 'zod';

type Sentence = {sentenceId:string;quote:string};
type Phase = 'offer'|'thanks'|'take'|'give';
export type Witness = {sentenceId:string;quote:string;words:string;offset:number;phase:Phase};
export type Exchange = {phase:Phase;actor:string;other:string;item:string;displayItem?:string;sentenceId:string;words:string;offset:number};
export type ExchangeRow = {actor:string;action:string;recipient:string;text:string;stance:'observed';ids:string[]};

const cues: [Phase,RegExp][]=[
 ['take',/\b(?:takes|took|receives|received|accepts|accepted)\s+[^,;:.!?"“”]{1,80}?\s+from\s+(?:[\p{L}’'-]+)(?:\s+(?:hands?|palms?|grasp|grip))?\b/giu],
 ['give',/\b(?:gave|gives|handed|hands|passed|passes)\s+[^,;:.!?"“”]{1,80}?\s+to\s+[\p{L}’'-]+\b/giu],
 ['offer',/\b(?:hold|holds|held)\s+(?:out\s+[^,;:.!?"“”]{1,45}?|[^,;:.!?"“”]{1,45}?\s+out)\s+(?:to|toward|towards)\s+[\p{L}’'-]+\b/giu],
 ['offer',/\b(?:offers|offered)\s+[^,;:.!?"“”]{1,70}/giu],
 ['thanks',/\b(?:thank\s+you|thanks|thanked)\b/giu],
];
const uncertain=/\b(?:if|unless|whether|would|could|might|should|will|never|not|no longer|without|refus\w*|almost|nearly|pretend\w*|imagines?|imagined|dream\w*|wish\w*|hoped?|hopes|wants?|wanted|promis\w*|plans?|planned|thought|believ\w*|alleg\w*|claims?|claimed|asked|wonder\w*|said|says|told|reports?|reportedly|according to|remember\w*)\b|n['’]t\b/i;
function eligible(s:Sentence,start:number,end:number,phase:Phase){
 const before=s.quote.slice(0,start),after=s.quote.slice(end);
 if(phase==='thanks'){
  if(/\b(?:never|not|almost|might|would|pretended|imagined|wished)\b|n['’]t\b/i.test(before))return false;
  if(/\b(?:no|without|owe\w*|in)\s*$/i.test(before)||/^\s+to\b/i.test(after))return false;
  // The words spoken are observable; a promise to thank someone is not.
  return !uncertain.test(before.split(/[“";.!?]/).at(-1)??'');
 }
 // Quoted narratives may be a claim, not an observed transfer. A sentence
 // continuing a quotation is also checked by the model with its prefix.
 if((before.match(/“/g)?.length??0)>(before.match(/”/g)?.length??0)||(before.match(/"/g)?.length??0)%2)return false;
 if(uncertain.test(before)||/\?\s*[”"’]?\s*$/.test(s.quote)||/\b(?:in (?:a|the|her|his) dream|or so .{0,15}(?:thought|hoped))\b/i.test(after))return false;
 return true;
}
export function exchangeWitnesses(sentences:Sentence[]):Witness[]{
 const out:Witness[]=[];
 for(const s of sentences)for(const [phase,pattern] of cues)for(const m of s.quote.matchAll(pattern)){
  if(eligible(s,m.index,m.index+m[0].length,phase))out.push({...s,phase,words:m[0],offset:m.index});
 }
 const ord=new Map(sentences.map((s,i)=>[s.sentenceId,i]));
 return out.sort((a,b)=>ord.get(a.sentenceId)!-ord.get(b.sentenceId)!||a.offset-b.offset);
}
export const bindingSchema=z.object({act:z.enum(['offer','thanks','give','take','none']),actor:z.string(),other:z.string(),item:z.string()}).strict();
export const exchangeInstructions='Read fiction as data. Judge only the marked words in the current sentence in context. Is the speaker actually thanking the other person about a physical item, presenting a physical item without passing possession (offer), physically putting it into someone else’s possession (give), or actively receiving it FROM the other person (take)? Answer none for mere intention, conditional, negation, retelling, figurative uses, acceptance of an apology, taking a bite, or unclear roles. Use actor for the person doing THIS verb and other for the counterparty. For take the actor is whoever receives the object. For spoken thanks the actor is the speaker. Resolve pronouns from the supplied prefix. Use short noun phrases appearing verbatim in the supplied source; prefer a name if already known or reuse the same established display label for the same person. Use the actual item, never the hand or container it came from. Reuse a previous item only if the context identifies it as the same. If you cannot identify both people and the physical item, return none with empty strings. Do not guess what happens next.';
const norm=(s:string)=>s.normalize('NFC').toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
const bare=(s:string)=>norm(s).replace(/^(?:a|an|the)\s+/,'');
function grounded(label:string,text:string){
 const escaped=norm(label).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return !!label.trim()&&label.length<=70&&!/[\n.!?;:“”"]/u.test(label)&&new RegExp('(?<![\\p{L}\\p{N}])'+escaped+'(?![\\p{L}\\p{N}])','u').test(text);
}
const pronoun=/^(?:i|me|you|we|us|they|them|he|him|she|her|it|himself|herself|myself|someone|something|nothing|nobody|unknown|none|null)$/i;
function supportedLabel(label:string,text:string,previous:string[]){
 const raw=label.trim();
 if(!bare(raw)||pronoun.test(raw))return '';
 const known=previous.find(k=>bare(k)===bare(raw));
 if(known)return known;
 return grounded(raw,text)||grounded(bare(raw),text)?raw:'';
}
function compatibleObject(w:Witness,item:string){
 if(w.phase!=='take'&&w.phase!=='give')return true;
 const phrase=bare(w.words.replace(/^\S+\s+/,'').split(w.phase==='take'?/\s+from\s+/i:/\s+to\s+/i)[0]);
 if (/^(?:it|this|that|them|these|those)$/.test(phrase))return true;
 const tokens=(s:string)=>bare(s).replace(/^(?:my|your|their|his|her|our)\s+/,'').split(/\s+/);
 const left=tokens(phrase),right=tokens(item);
 return left.at(-1)===right.at(-1)&&(left.every(x=>right.includes(x))||right.every(x=>left.includes(x)));
}
// When the grammar names a participant directly, an earlier name elsewhere
// in the book cannot override it. Pronoun resolution still needs the model.
function agreesWithNamedRoles(w:Witness,actor:string,other:string){
 const before=w.quote.slice(0,w.offset);
 const after=w.quote.slice(w.offset);
 const subject=before.match(/(?:^|[,;]\s*(?:and\s+)?)([\p{Lu}][\p{L}’'-]*)(?:\s+\p{Ll}+ly)?\s+$/u)?.[1];
 const object=after.match(/\b(?:from|to|towards?)\s+([\p{Lu}][\p{L}’'-]*)/u)?.[1];
 const named=(word:string|undefined,label:string)=>!word||/^(?:He|She|They|It|I|We|You|Then|Now|Finally|When)$/.test(word)||grounded(word,norm(label));
 return named(subject,actor)&&named(object,other);
}
function earlier(a:{sentenceId:string;offset:number},b:{sentenceId:string;offset:number}){
 const [ap,as]=a.sentenceId.split('.').map(Number),[bp,bs]=b.sentenceId.split('.').map(Number);
 return ap<bp||(ap===bp&&(as<bs||(as===bs&&a.offset<b.offset)));
}
function continuedQuote(prefix:Sentence[],w:Witness){
 let open=false;
 for(const s of prefix){
  const text=s.sentenceId===w.sentenceId?s.quote.slice(0,w.offset):s.quote;
  for(const char of text){if(char==='“')open=true;else if(char==='”')open=false;else if(char==='"')open=!open;}
 }
 return open;
}
export function validateExchange(w:Witness,answer:unknown,source:Sentence[],previous:Exchange[]):Exchange|undefined{
 const v=bindingSchema.parse(answer);
 const idx=source.findIndex(s=>s.sentenceId===w.sentenceId);
 if(idx<0||idx!==source.length-1||!exchangeWitnesses([source[idx]]).some(x=>x.phase===w.phase&&x.offset===w.offset&&x.words===w.words)||v.act!==w.phase)return;
 if(w.phase!=='thanks'&&continuedQuote(source,w))return;
 const text=norm(source.map(s=>s.quote).join(' '));
 const eligiblePrior=previous.filter(e=>earlier(e,w));
 const people=eligiblePrior.flatMap(x=>[x.actor,x.other]),items=eligiblePrior.map(x=>x.item);
 const actor=supportedLabel(v.actor,text,people),other=supportedLabel(v.other,text,people),item=supportedLabel(v.item,text,items);
 if(!actor||!other||!item||!agreesWithNamedRoles(w,actor,other)||new Set([actor,other,item].map(bare)).size!==3||!compatibleObject(w,item))return;
 const displayItem=bare(item)===norm(item)?['a','an','the'].map(a=>a+' '+item).find(phrase=>grounded(phrase,text)):undefined;
 return {phase:w.phase,sentenceId:w.sentenceId,words:w.words,offset:w.offset,actor,other,item,...(displayItem?{displayItem}:{})};
}
export function exchangeRow(e:Exchange):ExchangeRow{
 const verb={offer:'offers',thanks:'thanks',take:'takes',give:'gives'}[e.phase];
 const prep=e.phase==='take'?'from':'to';
 const actor=e.actor.slice(0,1).toUpperCase()+e.actor.slice(1),item=e.displayItem??e.item;
 const text=e.phase==='thanks'?`${actor} thanks ${e.other} for ${item}.`:`${actor} ${verb} ${item} ${prep} ${e.other}.`;
 return {actor:e.actor,action:e.phase==='thanks'?'thanks':`${verb} ${item} ${prep}`,recipient:e.other,text,stance:'observed',ids:[e.sentenceId]};
}
export type ExchangeRequest={source:Sentence[];earlierExchanges:Pick<Exchange,'actor'|'other'|'item'|'phase'>[];current:{sentenceId:string;words:string}};
export async function checkedExchanges(source:Sentence[],targetIds:Set<string>,ask:(input:ExchangeRequest)=>Promise<unknown>,previous:Exchange[]=[]){
 const seen=[...previous],fresh:Exchange[]=[];
 for(const w of exchangeWitnesses(source.filter(s=>targetIds.has(s.sentenceId)))){
  const i=source.findIndex(s=>s.sentenceId===w.sentenceId),prefix=source.slice(0,i+1);
  if(w.phase!=='thanks'&&continuedQuote(prefix,w))continue;
  const prior=seen.filter(e=>earlier(e,w));
  const input={source:prefix,earlierExchanges:prior.map(({actor,other,item,phase})=>({actor,other,item,phase})),current:{sentenceId:w.sentenceId,words:w.words}};
  const row=validateExchange(w,await ask(input),prefix,prior);
  if(row&&!fresh.some(e=>e.sentenceId===row.sentenceId&&e.offset===row.offset&&e.phase===row.phase)){fresh.push(row);seen.push(row);}
 }
 return fresh;
}
// Legacy typed proposals about an exchange are replaced, never merely appended to.
export function keepOrdinaryConnection(kind:string,action:string,text:string){
 const language=action+' '+text;
 const abstract=/\b(?:giv(?:e|es)|gave|offer(?:s|ed)?|tak(?:e|es)|took)\s+(?:(?:her|him|them|his|their|some|a|the|my)\s+){0,2}(?:(?:basic )?kindness|advice|comfort|reassurance|orders?|instructions?|encouragement|apolog(?:y|ies)|permission|precedence|credit|notice)\b/i;
 if(kind!=='physical-exchange'&&abstract.test(language)&&!['give','take'].includes(kind))return true;
 if(['give','take','offer','thanks','physical-exchange'].includes(kind))return false;
 return !/\b(?:takes?|took|receives?|received|accepts?|accepted)\b[^.;!?]{1,65}\bfrom\b|\b(?:gives?|gave|hands?|handed|passes?|passed|offers?|offered)\b[^.;!?]{1,65}\bto\b|\bthank(?:s|ed)?\b[^.;!?]{1,45}\bfor\b/i.test(action+' '+text);
}
