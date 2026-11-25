import {createHash} from 'node:crypto';
import type {BookDetail,PeoplePlaceFact} from '../contracts';
import type {PreparedWindow} from './chapter-workflow-store';

// Reviewed A21 correction for the frozen Jane Eyre edition. This is source
// adjudication, not a name-matching heuristic for arbitrary books. Keep the
// established living-person ID (including saved references/corrections), and
// give the cabinet occurrence its own ID. Raw shelf and user data stay intact.
const sharedId='terra:registry:c3fcea34dfb1a7ecedf6';
const portraitId=sharedId+':depiction-1785';
const sourceHashes=new Map([
 [1784,'20a71857b0d64fbe103eac94f35a02b4377cedfafaa63b7903cc8ddc7eaf2c0b'],
 [1785,'d40a91a053f8498e2d731366226e4ea23ac37a420b4d53fa7ace7d231f2e15dd'],
 [2877,'701aebba36aea0d1bb5777a619e72c092de8ccfd0e3dcbc8fb3fff5d74048f47'],
]);

export function repairPreparedIdentity(book:BookDetail,window:PreparedWindow):PreparedWindow {
 if((book as BookDetail&{editionFingerprint?:string}).editionFingerprint!=='5105386a93805ddeee0b')return window;
 const sourceMatches=(position:number)=>{
  const p=book.paragraphs[position-1];
  return p?.position===position&&createHash('sha256').update(p.text).digest('hex')===sourceHashes.get(position);
 };
 const exact=(f:PeoplePlaceFact,position:number,release:number)=>f.entityId===sharedId&&f.name==='St. John'&&f.kind==='person'&&f.availableThrough===release&&
  f.evidence.length===1&&f.evidence[0].position===position&&f.evidence[0].quote===book.paragraphs[position-1]?.text;
 const portrait=window.facts.find(f=>f.role==='introduction'&&exact(f,1785,1785));
 const living=window.facts.find(f=>f.role==='detail'&&exact(f,2877,2879)&&f.text==="Hannah identifies St. John as the sisters' brother and says he found their father.");
 if((!portrait&&!living)||!sourceMatches(1784)||!sourceMatches(1785))return window;
 // The earlier projection never inspects the later living-person disclosure.
 if(living&&!sourceMatches(2877))return window;
 const facts=window.facts.map(f=>f===portrait?{...f,entityId:portraitId}:f===living?{...f,role:'introduction' as const}:f);
 const findings=window.findings.map(f=>{
  if(f.verdict!=='supported')return f;
  const proposal=f.proposal.facts.map(p=>portrait&&p.role==='introduction'&&exact(p,1785,1785)?{...p,entityId:portraitId}:
   living&&f.id==='finding:5f9ab889a58f5e62d370'&&exact(p,2877,2879)?{...p,role:'introduction' as const}:p);
  return {...f,proposal:{...f.proposal,facts:proposal}};
 });
 return {...window,facts,findings};
}
