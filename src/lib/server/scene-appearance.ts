import type {BookDetail, Evidence, PeoplePlaceCard, PeoplePlaceFact} from '../contracts';

function narrated(f:PeoplePlaceFact) {
 return !f.context || (f.context.mode==='narrated' && ['current','timeless'].includes(f.context.time));
}
const families=[
 {target:/\b(?:she|her|hers|the woman)\b/i,subject:/^(?:She|Her)\b/i,label:'she/her'},
 {target:/\b(?:he|him|his|the man)\b/i,subject:/^(?:He|His)\b/i,label:'he/him'},
];
const newParticipant=/\b(?:another|other|second|unknown|unidentified|different|strange) (?:woman|man|girl|boy|person|visitor)\b/i;
const departed=/\b(?:leaves|left|departed|disappears|disappeared|walks away|walked away)\b/i;

// A pronoun is not an identity. Require a recent, cited fact about one person
// in this very scene, with an unbroken chain of compatible mentions.
export function scenePronouns(book:BookDetail,point:number,text:string,cards:PeoplePlaceCard[]) {
 const target=book.paragraphs.find(p=>p.position===point);
 if(!target || target.text!==text)return [];
 const nearby=book.paragraphs.filter(p=>p.sceneId===target.sceneId&&p.position>=point-3&&p.position<=point);
 return families.flatMap(family=>{
  if(!family.target.test(text))return [];
  const candidates=cards.filter(c=>c.kind==='person'&&c.facts.some(f=>narrated(f)&&family.subject.test(f.text)&&f.availableThrough<=point&&
   f.evidence.some(e=>nearby.some(p=>p.position===e.position&&p.text.includes(e.quote))&&
    nearby.filter(p=>p.position>=e.position).every(p=>family.target.test(p.text)&&!newParticipant.test(p.text)&&!departed.test(p.text)))));
  return candidates.length===1?[{id:candidates[0].id,pronouns:family.label}]:[];
 });
}

// Recover only directly attested traits, never an entire character summary.
// Require agreement between an entity-bound fact and its verbatim source.
export function disclosedHair(book:BookDetail,point:number,card:PeoplePlaceCard) {
 const details=card.facts.filter(f=>f.role==='detail'&&narrated(f)&&f.availableThrough<=point&&/\bhair\b/i.test(f.text));
 const latest=Math.max(...details.map(f=>f.availableThrough));
 const values=new Map<string,Evidence>();
 const labels=[card.name,...card.aliases].map(n=>n.toLowerCase());
 for(const f of details.filter(f=>f.availableThrough===latest)){
  if(/\b(?:seems?|might|perhaps|not|wig|disguise|remembers?|used to|once had)\b/i.test(f.text))return;
  // A character's fact can describe someone else's hair (e.g. “She sees…”).
  const owner=f.text.match(/^(.+?) (?:has|had|wears) /i)?.[1]?.toLowerCase();
  if(!owner||(!['she','he','they'].includes(owner)&&!labels.includes(owner)))continue;
  for(const e of f.evidence){
   if(e.position>f.availableThrough||!book.paragraphs.some(p=>p.position===e.position&&p.text.includes(e.quote)))continue;
   const m=e.quote.match(/^(?:Her|His|Their|[\p{Lu}][\p{L}’'-]*['’]s) ((?:(?:white|light|dark|golden|ash|reddish)[- ])?(?:blond[e]?|brown|black|red|auburn|grey|gray|silver|white)) hair\b(?: (?:is|was) (braided)(?: (back))?)?/iu);
   if(!m||!f.text.toLowerCase().includes(m[1].toLowerCase()))continue;
   const possessive=m[0].split(' ')[0].toLowerCase();
   if(!['her','his','their'].includes(possessive)&&!labels.includes(possessive.replace(/['’]s$/,'')))continue;
   const braid=m[2]&&/\bbraided\b/i.test(f.text)?' braided'+(m[3]?' back':''):'';
   values.set(m[1].toLowerCase()+' hair'+braid,{position:e.position,quote:m[0]});
  }
 }
 if(values.size===1){const [detail,evidence]=[...values][0];return {detail,evidence};}
}
