'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight, X} from 'lucide-react';
import type {ReadingHelpAnswer,ReadingHelpRequest} from '@/lib/contracts';
import {api} from '@/lib/client';

export function ReadingHelpPanel({id, context, hidden, beforeRequest, onEvidence, onClose}:{
  id:string; context:Omit<ReadingHelpRequest,'action'>; hidden:boolean;
  beforeRequest:()=>Promise<unknown>; onEvidence:(position:number)=>void; onClose:()=>void;
}) {
  type Action = ReadingHelpRequest['action'];
  const [request,setRequest] = useState<{action:Action}|null>(()=>context.selection ? {action:'explain'} : null);
  const [result,setResult] = useState<{request:typeof request; answer?:ReadingHelpAnswer; error?:string}|null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus({preventScroll:true});},[]);
  const {position,cutoff,revision,knowledgeVersion,selection} = context;
  useEffect(()=>{
    if (!request) return;
    const controller = new AbortController();
    const run = async () => {
      await beforeRequest();
      if (controller.signal.aborted) return;
      const answer = await api.readingHelp(id,{position,cutoff,revision,knowledgeVersion,action:request.action,
        ...(request.action==='explain' && selection ? {selection} : {})},controller.signal);
      if (!controller.signal.aborted) setResult({request,answer});
    };
    run().catch(error=>{if(!controller.signal.aborted)setResult({request,error:error.message});});
    return ()=>controller.abort();
  },[id,request,position,cutoff,revision,knowledgeVersion,selection,beforeRequest]);
  const visible = result?.request === request ? result : null;
  const actions: Array<[Action,string]> = [['explain',selection?'Explain selection':'Explain this paragraph'],['recap','Recap this scene'],['lead','What happened earlier?']];
  return <aside hidden={hidden} className="context-panel reading-help-panel" aria-label="Reading help">
    <div className="panel-heading"><div><span className="eyebrow">READING HELP</span>
      <h2 tabIndex={-1} ref={heading}>{selection?'Explain selection':'I lost the thread'}</h2></div>
      <button className="icon-button" aria-label="Close reading help" onClick={onClose}><X size={17}/></button></div>
    <div className="help-actions">{actions.map(([action,label])=><button key={action} disabled={action==='explain'?position>cutoff:cutoff===0}
      aria-pressed={request?.action===action} onClick={()=>setRequest({action})}><span>{label}</span><ArrowUpRight size={14}/></button>)}</div>
    {cutoff===0 && <p>Reading help is available once the first page is displayed.</p>}
    <div aria-live="polite" className="explain-box">
      {request&&!visible&&<p>Reading the supporting passages…</p>}
      {visible?.error&&<p>{visible.error}</p>}
      {visible?.answer&&<>{visible.answer.selection&&<blockquote>{visible.answer.selection}</blockquote>}
        <p>{visible.answer.text}</p>
        {visible.answer.evidence.map((e,i)=><button className="evidence-quote" key={i} data-aid-trigger={`help:${e.position}:${i}`} onClick={()=>onEvidence(e.position)}>
          <span>“{e.quote}”<small>Paragraph {e.position} <ArrowUpRight size={12}/></small></span></button>)}</>}
    </div>
  </aside>;
}
