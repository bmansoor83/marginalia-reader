import type {BookDetail,Evidence,VisualProfile} from '../contracts';
import {neutralizeNarrativeContext,type NeutralNames} from '../illustrations/source';

/** One bounded source packet: local context informs the target without creating a montage. */
export function illustrationSourceContext(book:BookDetail,point:number,evidence:Evidence[],labels:string[],names:NeutralNames={},targetText?:string) {
 const cap=Math.min(point,book.progress.cutoff,book.paragraphCount),anchor=book.paragraphs.find(p=>p.position===cap);
 if(!anchor)throw Error('No eligible context anchor.');
 const selected=new Map<number,BookDetail['paragraphs'][number]>();
 // Preserve full evidence paragraphs, then nearby earlier context in the same narrative scene.
 for(const e of evidence){const p=book.paragraphs.find(p=>p.position===e.position&&p.position<=cap);if(p&&p.text.includes(e.quote))selected.set(p.position,p);}
 let budget=10000-[...selected.values()].reduce((sum,p)=>sum+p.text.length,0);
 for(const p of book.paragraphs.filter(p=>p.sceneId===anchor.sceneId&&p.position<=cap).slice(-8).reverse()){
  if(selected.has(p.position))continue;
  // Standalone parenthetical asides are optional narration, not setting context.
  // Direct evidence above remains intact, including a selected parenthetical passage.
  if(/^\s*\([\s\S]*\)\s*$/u.test(p.text))continue;
  if(p.text.length>budget)continue;selected.set(p.position,p);budget-=p.text.length;
 }
 const source=[...selected.values()].sort((a,b)=>a.position-b.position);
 const context=source.map(p=>`Paragraph ${p.position}: ${p.text}`).join('\n');
 const neutral=neutralizeNarrativeContext(context,{title:book.title,author:book.author},labels,names);
 const target=targetText?neutralizeNarrativeContext(targetText,{title:book.title,author:book.author},labels,neutral.names).text:undefined;
 return {text:neutral.text,target,names:neutral.names,evidence:source.map(p=>({position:p.position,quote:p.text})),through:Math.max(cap,...source.map(p=>p.position))};
}
// A world detail can cite the technology sentence but omit its dateline.
// Recover only a standalone calendar statement immediately preceding that
// exact quotation. Never import the rest of an earlier scene into a brief.
export function settingDatelines(book:BookDetail,point:number,profiles:VisualProfile[]):Evidence[] {
 const found=new Map<number,Evidence>();
 const cap=Math.min(point,book.progress.cutoff);
 for(const profile of profiles){
  if(profile.kind!=='world'||!profile.approved||profile.availableThrough>cap)continue;
  for(const detail of profile.details){
   if(detail.origin!=='source'||detail.availableThrough>cap||detail.validFrom>point||(detail.validUntil!==undefined&&detail.validUntil<point))continue;
   for(const e of detail.evidence){
    if(e.position>cap||e.position>detail.availableThrough||!e.quote.trim())continue;
    const text=book.paragraphs.find(p=>p.position===e.position)?.text;
    if(!text)continue;
    const match=text.match(/^\s*((?:(?:the year is|it is the year)\s+\d{1,4}(?:\s+(?:BCE?|CE|AD))?|\d{3,4}(?:\s+(?:BCE?|CE|AD))?)[.!])\s+/iu);
    if(match&&text.slice(match[0].length).startsWith(e.quote))found.set(e.position,{position:e.position,quote:match[1]});
   }
  }
 }
 return [...found.values()].sort((a,b)=>a.position-b.position);
}

export function illustrationPrompt(kind:'person'|'thing'|'place'|'scene',source:string,target:string) {
 return `Create one literary ink and watercolor illustration with restrained natural colors.\n\nTARGET\n${target}\n\nELIGIBLE SOURCE CONTEXT\n${source}\n\nDEPICTION RULES\nGround the design in the selected passage and applicable facts already established about this world: what people wear, how things are made and fastened, what lights the space, and how buildings and transport work. Use these details only where relevant to this moment; do not turn earlier examples into extra scenery. A calendar date orders events. Even when its numerals resemble an Earth year, it does not identify an Earth culture, era, technology or style. Use a real-world historical comparison only when the source explicitly makes that connection, and only for the feature it describes. For garments and made objects keep the stated item, material, color and function. Let evidence about local construction guide cut, seams, closures and hardware. Preserve explicitly described modern or invented features, including mixtures. If construction is unspecified, keep it unobtrusive. A guild, occupation, weapon or single tool does not establish the design of an entire world. Preserve uncertainty, disguises and narrative framing. subject type: ${kind}. Render no text or logos.`;
}
