'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookDetail, Evidence, IllustrationResponse, PeoplePlaceCard } from '@/lib/contracts';
import {Ellipsis} from 'lucide-react';
import {IllustrationDialog,IllustrationOptions} from './illustration-options';
import styles from './page-illustration-panel.module.css';

type Props={book:BookDetail;position:number;cutoff:number;onClose?:()=>void;onEvidence:(e:Evidence)=>void;entity?:PeoplePlaceCard;beforeGenerate?:()=>Promise<unknown>};
export function PageIllustrationPanel({book,position,cutoff,onClose,onEvidence,entity,beforeGenerate}:Props) {
 const page=book.pages.find(p=>position>=p.start&&position<=p.end);
 const [profileVersion,setProfileVersion]=useState(0);
 const target=entity?`entityId=${encodeURIComponent(entity.id)}`:`pageId=${encodeURIComponent(page?.id??'')}&position=${position}`;
 const key=`${book.id}:${book.revision}:${target}:${cutoff}:${profileVersion}`;
 const [loaded,setLoaded]=useState<{key:string;data:IllustrationResponse}|null>(null),data=loaded?.key===key?loaded.data:null;
 const [message,setMessage]=useState<{key:string;text:string}|null>(null),error=message?.key===key?message.text:'';
 const [busy,setBusy]=useState(false),[correction,setCorrection]=useState('');
 const [pollAttempt,setPollAttempt]=useState(0); const failures=useRef(0),sequence=useRef(0);
 const base=`/api/books/${encodeURIComponent(book.id)}/illustrations`;
 const load=useCallback(async()=>{
  if(!entity&&!page)return;
  const seq=++sequence.current;
  try {
   const res=await fetch(`${base}?${target}&cutoff=${cutoff}`,{cache:'no-store'}),result=await res.json();
   if(!res.ok)throw Error(result.error||'Unable to load illustrations.');
   if(seq===sequence.current){failures.current=0;setLoaded({key,data:result});setMessage(null);}
  } catch(e){if(seq===sequence.current){failures.current++;setMessage({key,text:e instanceof Error?e.message:'Unable to load illustrations.'});}}
  finally {if(seq===sequence.current)setPollAttempt(v=>v+1);}
 },[base,target,cutoff,key,entity?.id,page?.id]);
 useEffect(()=>{setLoaded(null);setMessage(null);failures.current=0;void load();return()=>{sequence.current++;};},[load]);
 const active=data?.job?.status==='queued'||data?.job?.status==='running';
 useEffect(()=>{
  if(!active&&!error)return;
  const timer=setTimeout(()=>void load(),Math.min(10000,1500*2**Math.min(failures.current,3)));
  return()=>clearTimeout(timer);
 },[active,error,pollAttempt,load]);
 async function mutate(url:string,method:'POST'|'DELETE',body:object) {
  if(busy)return;setBusy(true);const seq=++sequence.current;
  try {
   if(url===base)await beforeGenerate?.();
   if(seq!==sequence.current)return;
   const res=await fetch(url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)}),result=await res.json();
   if(!res.ok)throw Error(result.error||'Unable to complete request.');
   if(seq===sequence.current){setMessage(null);if(url.endsWith('/references')){await load();}else setLoaded({key,data:result});}
  } catch(e){if(seq===sequence.current)setMessage({key,text:e instanceof Error?e.message:'Unable to complete request.'});}
  finally {setBusy(false);}
 }
 const pictures=entity?(data?.illustrations??[]):data?.illustration?[data.illustration]:[];
 const [options,setOptions]=useState<{key:string;id:string}|null>(null);
 const [restoreError,setRestoreError]=useState(''),[restoring,setRestoring]=useState(false);
 const heading=useRef<HTMLHeadingElement>(null);
 const hidden=data?.readerHiddenImages??[],anyImage=pictures.length>0||hidden.length>0;
 const open=options?.key===key?options.id:null,selected=pictures.find(i=>i.id===open);
 const preferred=selected?data?.references?.find(r=>r.sourceIllustrationId===selected.id):undefined;
 async function feedback(id:string,action:'hide'|'show'|'flag',note?:string){
  const res=await fetch(`${base}/${encodeURIComponent(id)}/feedback`,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action,note,cutoff})});
  if(!res.ok)throw Error((await res.json()).error||'Could not save image feedback.');
  await load();
  if(action!=='flag'){setOptions(null);heading.current?.focus();}
 }
 const allowed=entity?cutoff>0:Boolean(page&&position<=Math.min(cutoff,page.end));
 return <section className={styles.panel} aria-label={entity?`${entity.name} illustrations`:'Scene illustration'}>
  <header><h3 ref={heading} tabIndex={-1}>{entity?'Illustrations':'Scene illustration'}</h3>
   {!entity&&page&&<small className={styles.meta}>Page {page.label} · passage {position}</small>}
   {!!hidden.length&&<button className={styles.hiddenLink} aria-label={`Manage hidden images (${hidden.length})`} onClick={()=>{setRestoreError('');setOptions({key,id:'hidden'});}}>{hidden.length} hidden</button>}
   {onClose&&<button onClick={onClose}>Close</button>}
  </header>
  <div className={styles.gallery}>{pictures.map((image,index)=><figure key={image.id}>
   <img src={image.assetUrl} alt={image.altText}/>
   <button className={styles.more} title="Image options" aria-label={`Image options for illustration ${index+1}`} aria-haspopup="dialog" onClick={()=>setOptions({key,id:image.id})}><Ellipsis size={17}/></button>
  </figure>)}</div>
  {selected&&<IllustrationOptions key={key+selected.id} image={selected} onClose={()=>setOptions(null)} onEvidence={onEvidence} onFeedback={(action,note)=>feedback(selected.id,action,note)} reference={!entity&&selected.usedReferenceLabels?<div className={styles.muted}>
   <p>{selected.usedReferenceLabels.length?'Used preferred appearance: '+selected.usedReferenceLabels.join(', '):'Used the text only.'}</p>
   {!selected.usedReferenceLabels.length&&data?.references?.filter(r=>r.entityId&&selected.scenePeople?.includes(r.entityId)&&r.availableThrough>selected.sourceEnd).slice(0,1).map(r=><p key={r.id}>{r.label}’s marked portrait is available from passage {r.availableThrough}.</p>)}
   {selected.appearanceSources?.map(s=><p key={s.label+s.position}>{s.label}’s hair description came from passage {s.position}.</p>)}
  </div>:entity&&
   <div className={styles.actions}>{preferred?<><span className={styles.approved}>Preferred appearance</span><button disabled={busy} onClick={()=>void mutate(`${base}/references`,'DELETE',{referenceId:preferred.id,cutoff})}>Stop using this appearance</button></>:<button disabled={busy} onClick={()=>void mutate(`${base}/references`,'POST',{illustrationId:selected.id,cutoff,label:entity.name})}>Use this appearance</button>}</div>}/>}
  {open==='hidden'&&!!hidden.length&&<IllustrationDialog title="Hidden images" onClose={()=>setOptions(null)}>
   {hidden.map((image,index)=><div className={styles.restoreRow} key={image.id}><span>Illustration {index+1} · {new Date(image.createdAt).toLocaleDateString()}</span><button disabled={restoring} onClick={async()=>{setRestoring(true);setRestoreError('');try{await feedback(image.id,'show');}catch(e){setRestoreError(e instanceof Error?e.message:'Could not show image.');}finally{setRestoring(false);}}}>Show image</button></div>)}
   {restoreError&&<p role="alert">{restoreError}</p>}
  </IllustrationDialog>}
  {active&&<p role="status">Creating illustration…</p>}
  {data?.job?.status==='failed'&&<p role="status">{data.job.error}</p>}
  {error&&<p role="alert">{error}</p>}
  {data&&!data.configured&&<p>Add an OpenAI API key to enable illustrations.</p>}
  <button className={styles.generate} disabled={!allowed||!data?.configured||busy||active} onClick={()=>void mutate(base,'POST',{...(entity?{entityId:entity.id}:{pageId:page?.id,position,subject:'scene',regenerate:Boolean(anyImage||data?.hidden)}),cutoff})}>
   {entity?(anyImage?'Add another illustration':'Illustrate '+entity.name):anyImage||data?.hidden?'Regenerate scene':page&&cutoff<page.end?'Illustrate this scene so far':'Illustrate this scene'}
  </button>
  {!allowed&&<p className={styles.muted}>Open this passage in the book to illustrate it.</p>}
  {entity&&<details><summary>Correct appearance</summary><p>Tell us what looks wrong. We’ll remember the correction for future illustrations.</p><textarea aria-label="Appearance correction" value={correction} maxLength={1200} placeholder="e.g. She has tightly curled hair" onChange={e=>setCorrection(e.target.value)}/><button disabled={busy||!correction.trim()} onClick={async()=>{setBusy(true);try{const response=await fetch(`/api/books/${encodeURIComponent(book.id)}/visual-profiles/correction`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({entityId:entity.id,text:correction,cutoff})});const value=await response.json();if(!response.ok)throw Error(value.error);setCorrection('');setProfileVersion(v=>v+1);}catch(e){setMessage({key,text:e instanceof Error?e.message:'Unable to save correction.'});}finally{setBusy(false);}}}>Remember correction</button></details>}
 </section>;
}

export function PageSceneIllustration(props:Props) {
 const page=props.book.pages.find(p=>props.position>=p.start&&props.position<=p.end);
 return <details key={page?.id} className={styles.scene}><summary>Add or view a scene illustration</summary><PageIllustrationPanel {...props}/></details>;
}
