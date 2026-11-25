'use client';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {EyeOff,Flag,X} from 'lucide-react';
import type {PageIllustration,Evidence} from '@/lib/contracts';
import styles from './page-illustration-panel.module.css';

export function IllustrationDialog({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){
 const id=useId(),dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close();},[]);
 return <dialog ref={dialog} className={styles.dialog} aria-labelledby={id}
  onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}
  onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();onClose();}}}>
  <div className={styles.sheet}><header><strong id={id}>{title}</strong><button type="button" aria-label="Close image options" onClick={onClose}><X size={16}/></button></header>{children}</div>
 </dialog>;
}
type Props={image:PageIllustration;onClose:()=>void;onFeedback:(action:'hide'|'flag',note?:string)=>Promise<void>;onEvidence:(e:Evidence)=>void;reference?:ReactNode};
export function IllustrationOptions({image,onClose,onFeedback,onEvidence,reference}:Props){
 const actionsFocus=useRef<HTMLButtonElement>(null);
 const focusFlag=()=>requestAnimationFrame(()=>actionsFocus.current?.focus());
 const [editing,setEditing]=useState(false),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
 async function save(action:'hide'|'flag'){
  setBusy(true);setError('');
  try{await onFeedback(action,action==='flag'?note.trim():undefined);if(action==='flag'){setSaved(true);setEditing(false);setNote('');focusFlag();}}
  catch(e){setError(e instanceof Error?e.message:'Could not save this change.');}finally{setBusy(false);}
 }
 return <IllustrationDialog title="Image options" onClose={onClose}>
  <span className={styles.status}>AI illustration · Unreviewed</span>
  {editing?<form onSubmit={e=>{e.preventDefault();void save('flag');}}>
   <label>Which detail looks wrong?<textarea autoFocus maxLength={1000} required value={note} onChange={e=>setNote(e.target.value)}/></label>
   <small>Your note is saved with this image.</small>
   <div className={styles.actions}><button disabled={busy||!note.trim()}>Save flag</button><button type="button" disabled={busy} onClick={()=>{setEditing(false);focusFlag();}}>Cancel</button></div>
  </form>:<>
   <button ref={actionsFocus} className={styles.choice} disabled={busy} onClick={()=>{setEditing(true);setSaved(false);}}><Flag size={15}/>Flag a detail</button>
   <button className={styles.choice} disabled={busy} onClick={()=>void save('hide')}><EyeOff size={15}/>Hide this image</button>
   {saved&&<span role="status">Flag saved</span>}
   {!!image.flaggedDetails?.length&&<details><summary>Flagged details ({image.flaggedDetails.length})</summary><ul>{image.flaggedDetails.map((t,n)=><li key={n}>{t}</li>)}</ul></details>}
   {reference}
   <details><summary>Source passages</summary><div className={styles.actions}>{image.evidence.filter((e,i,all)=>all.findIndex(a=>a.position===e.position)===i).map(e=><button key={e.position} onClick={()=>{onClose();onEvidence(e);}}>Passage {e.position}</button>)}</div></details>
  </>}
  {error&&<p role="alert">{error}</p>}
 </IllustrationDialog>;
}
