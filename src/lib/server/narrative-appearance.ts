import {createHash} from 'node:crypto';
import type {AppearanceTrait,BookDetail,Claim,DepictionPermission,DepictionDependency,PeoplePlaceFact} from '../contracts';
import {getBook,getPeoplePlaces,libraryDatabase as db} from './storage';
import {projectPeoplePlaces} from '../reader/story-projection';
import {containsIllustrationLabel,neutralizeNarrativeContext,type NeutralNames} from '../illustrations/source';

export const DEPICTION_POLICY_VERSION='appearance-baselines-v1';
db.exec('CREATE TABLE IF NOT EXISTS appearance_knowledge(book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,revision INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(book_id,revision))');
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
type Compiled={fingerprint:string;claims:Claim[];permissions:DepictionPermission[]};
const specs:{trait:AppearanceTrait;values:string;feature:string;label:string}[]=[
 {trait:'eye-color',values:'brown|blue|green|grey|gray|hazel|black',feature:'eyes',label:'eyes'},
 {trait:'hair-color',values:'black|brown|blond|blonde|red|auburn|grey|gray|white',feature:'hair',label:'hair'},
 {trait:'hair-texture',values:'curly|coiled|tightly curled|straight|wavy',feature:'hair',label:'hair'},
 {trait:'skin-tone',values:'dark brown|light brown|brown|dark|pale|black',feature:'skin',label:'skin'},
];
// Allow only short, direct named descriptions. Proposals outside this grammar remain unspecified.
const uncertain=/\b(?:seem\w*|appear\w*|perhaps|maybe|according|report\w*|suspect\w*|believ\w*|thought|said|told|claim\w*|rumou?r\w*|not|never|if|would|could|might|dream\w*|remember\w*|child\w*|young\w*|once|used to|years? ago|flashback)\b/i;
const storyRelevant=/\b(?:recogn\w*|identit\w*|identif\w*|reveal\w*|secret\w*|unique|unmistakable|distinctive|only|sole|clue\w*|pro(?:of|ve\w*)|betray\w*|disguis\w*|mask\w*|conceal\w*|hidden|hid|twin\w*|family|brother|sister|mother|father|daughter|son|parent|sibling|lineage|heir|key|unlock\w*|password|signal|prophec\w*|chosen|rare|familiar|guilty|culprit|impostor|resembl\w*|kinship|bloodline|inherit\w*|birthmark\w*|scar\w*|tattoo\w*|uniform\w*|insignia\w*|changed?|became|become|turn(?:ed|s)?|dy(?:e|ed|ing)|wig\w*|contact lenses|injur\w*|blind\w*|bleach\w*|shav\w*|cut\w*|grew|grown|tan\w*|sunburn\w*|darkened|paled|lightened|illusion\w*|magic\w*|transform\w*|species|ancestor\w*|royal\w*|pregnan\w*)\b/i;
const concealedScene=/\b(?:unidentified|unknown (?:man|woman|person)|mask\w*|disguis\w*|conceal\w*|veil\w*|anonymous|hidden face|hood hid|dream|flashback|childhood|younger self)\b/i;
function fingerprint(book:BookDetail,facts:PeoplePlaceFact[]){return hash({policy:DEPICTION_POLICY_VERSION,revision:book.revision,source:book.paragraphs.map(p=>[p.id,p.position,p.sceneId,p.chapterId,p.text]),chapters:book.chapters,scenes:book.scenes,facts});}
function load(book:BookDetail):Compiled|null{const row=db.prepare('SELECT data FROM appearance_knowledge WHERE book_id=? AND revision=?').get(book.id,book.revision) as {data:string}|undefined;return row?JSON.parse(row.data):null;}
function sourceFacts(book:BookDetail){return (getPeoplePlaces(book.id,book.revision)??[]).filter(f=>f.evidence.length&&f.evidence.every(e=>e.position<=f.availableThrough&&book.paragraphs.find(p=>p.position===e.position)?.text.includes(e.quote)));}

/** Automatic local compilation: no image generation or additional paid model call.
 * The contextual screen is intentionally conservative; it is not proof of narrative irrelevance.
 */
export function compileAppearanceKnowledge(book:BookDetail):Compiled {
 const facts=sourceFacts(book),stamp=fingerprint(book,facts),cached=load(book);if(cached?.fingerprint===stamp)return cached;
 const claims:Claim[]=[],permissions:DepictionPermission[]=[];
 const shiftedFrames=new Set(book.scenes.filter(scene=>/\b(?:dream\w*|nightmare\w*|flashback\w*|recollection\w*|childhood|remembered|imagined|hypothetical|years? ago)\b/i.test((book.chapters.find(c=>c.id===scene.chapterId)?.title??'')+' '+book.paragraphs.filter(p=>p.sceneId===scene.id).map(p=>p.text).join(' '))).map(s=>s.id));
 for(const paragraph of book.paragraphs){
  const cards=projectPeoplePlaces(facts,paragraph.position).cards.filter(c=>c.kind==='person'),lower=paragraph.text.toLowerCase();
  for(const card of cards)for(const name of [card.name,...card.aliases]){
   if(!lower.includes(name.toLowerCase()))continue;
   // Ambiguous names and generic descriptions cannot establish visual identity across chapters.
   if(cards.filter(c=>[c.name,...c.aliases].some(n=>n.toLowerCase()===name.toLowerCase())).length!==1||!/^\p{Lu}[\p{L}'’ -]{1,70}$/u.test(name)||/^(?:The |A |An |Man |Woman |Visitor)/.test(name))continue;
   const knownFrom=Math.min(...facts.filter(f=>f.entityId===card.id&&f.name.toLowerCase()===name.toLowerCase()).map(f=>f.availableThrough));
   if(!Number.isFinite(knownFrom))continue;
   for(const spec of specs){
    const patterns=[new RegExp(`\\b${escape(name)} (?:has|had) (${spec.values}) ${spec.feature}\\b`,'giu'),new RegExp(`\\b${escape(name)}['’]s ${spec.feature} (?:is|was|are|were) (${spec.values})\\b`,'giu')];
    for(const pattern of patterns)for(const match of paragraph.text.matchAll(pattern)){
     const value=match[1].toLowerCase(),quote=match[0];
     const id='appearance:'+hash([book.id,book.revision,card.id,paragraph.position,spec.trait,value,match.index]).slice(0,24);
     if(claims.some(c=>c.id===id))continue;
     const claim:Claim={id,subjectId:card.id,subject:name,subjectKind:'person',predicate:spec.trait,object:value,kind:'assertion',attribution:'narrator',text:quote,evidence:[{position:paragraph.position,quote}],availableThrough:paragraph.position,revision:book.revision,appearance:{entityId:card.id,trait:spec.trait,value,context:{time:'current',aboutTime:null,mode:'narrated'}}};
     // A quoted, uncertain or time-shifted assertion isn't a reliable baseline. Keep it out
     // of admitted claims as well as the image projection; exact text alone is not entailment.
     const prefix=paragraph.text.slice(0,match.index);
     const contextual=facts.some(f=>f.entityId===card.id&&f.evidence.some(e=>e.position===paragraph.position)&&f.context&&(f.context.mode!=='narrated'||!['current','timeless'].includes(f.context.time)));
     const isUncertain=shiftedFrames.has(paragraph.sceneId)||contextual||paragraph.text.includes('?')||uncertain.test(paragraph.text)||/["“”]/u.test(paragraph.text)||/['‘’]/u.test(prefix.replace(/\p{L}['’]\p{L}/gu,''));
     if(isUncertain)continue;
     claims.push(claim);
     const related=book.paragraphs.filter(p=>new RegExp(`\\b(?:${spec.feature}|${escape(value)})\\b`,'iu').test(p.text));
     const hazard=related.some(p=>{const index=book.paragraphs.indexOf(p);return storyRelevant.test(book.paragraphs.slice(Math.max(0,index-1),index+2).map(x=>x.text).join(' '));});
     const otherValues=book.paragraphs.some(p=>cards.some(c=>c.id===card.id)&&[...p.text.matchAll(new RegExp(`\\b${escape(name)} (?:has|had) (${spec.values}) ${spec.feature}\\b`,'giu'))].some(m=>m[1].toLowerCase()!==value));
     const risk=hazard||otherValues?'restricted':'low';
     permissions.push({id:'depiction:'+id,claimId:id,entityId:card.id,trait:spec.trait,value,disclosedAt:paragraph.position,permittedFrom:risk==='low'?knownFrom:paragraph.position,risk,reason:hazard?'Context contains an identity, plot, concealment or appearance-change signal.':otherValues?'Conflicting appearance values prevent baseline reuse.':'Direct named appearance description; no contextual risk signal found by the conservative local policy.',assessmentThrough:book.paragraphCount,policyVersion:DEPICTION_POLICY_VERSION});
    }
   }
  }
 }
 for(const permission of permissions){if(new Set(permissions.filter(p=>p.entityId===permission.entityId&&p.trait===permission.trait).map(p=>p.value)).size>1){permission.risk='restricted';permission.permittedFrom=permission.disclosedAt;permission.reason='Conflicting trait values prevent baseline reuse.';}}
 const result={fingerprint:stamp,claims,permissions};
 db.prepare('INSERT INTO appearance_knowledge(book_id,revision,data) VALUES(?,?,?) ON CONFLICT(book_id,revision) DO UPDATE SET data=excluded.data').run(book.id,book.revision,JSON.stringify(result));return result;
}
/** Ordinary narrative readers never receive early-depiction exceptions. */
export function getAppearanceClaims(book:BookDetail):Claim[]{const cached=load(book);return cached?.fingerprint===fingerprint(book,sourceFacts(book))?cached.claims:[];}

export function resolveDepictableAppearance(book:BookDetail,point:number,subjects:string[],sceneText:string,names:NeutralNames){
 const compiled=compileAppearanceKnowledge(book),cap=Math.min(point,book.progress.cutoff);
 const visible=projectPeoplePlaces(sourceFacts(book),cap).cards;
 if(concealedScene.test(sceneText))return {prompt:'',dependencies:[] as DepictionDependency[],allowReferences:false};
 const allowed=compiled.permissions.filter(p=>p.risk==='low'&&p.permittedFrom<=cap&&subjects.includes(p.entityId)&&visible.some(c=>c.id===p.entityId));
 // Only isolated, normalized traits are exported. No later prose, name, evidence or scene.
 const lines=allowed.map(p=>{const card=visible.find(c=>c.id===p.entityId)!;const label=neutralizeNarrativeContext(card.name,{title:book.title,author:book.author},Object.keys(names),names).text;const feature=specs.find(s=>s.trait===p.trait)!.label;return `${label}: ${p.value} ${feature}.`;});
 return {allowReferences:true,prompt:lines.length?'\n\nPermitted baseline appearance details (appearance only; preserve disguises and scene-specific details):\n'+[...new Set(lines)].join('\n'):'',dependencies:allowed.map(p=>({permissionId:p.id,fingerprint:hash([compiled.fingerprint,p])}))};
}
export function depictionDependenciesCurrent(book:BookDetail,dependencies:DepictionDependency[]) {
 if(!dependencies.length)return true;const compiled=load(book);if(!compiled||compiled.fingerprint!==fingerprint(book,sourceFacts(book)))return false;
 return dependencies.every(d=>compiled.permissions.some(p=>p.id===d.permissionId&&p.risk==='low'&&p.permittedFrom<=book.progress.cutoff&&hash([compiled.fingerprint,p])===d.fingerprint));
}
