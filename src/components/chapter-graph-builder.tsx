'use client';
import {useEffect,useState} from 'react';
import type {BookDetail,GraphBuildStatus} from '@/lib/contracts';

type Status={configured:boolean;builds:GraphBuildStatus[]};
const price=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:3,maximumFractionDigits:3}).format(n);
export function ChapterGraphBuilder({book,position,onPublished}:{book:BookDetail;position:number;onPublished:()=>void}){
 const here=book.chapters.find(c=>c.start<=position&&c.end>=position);
 const defaultChapter=(here&&(!/^(cover|copyright|table of contents|dedication|title page)/i.test(here.title))?here:book.chapters.find(c=>/^chapter\s+1\b/i.test(c.title))??here)??book.chapters[0];
 const [chosen,choose]=useState(defaultChapter?.id??''),[data,setData]=useState<Status|null>(null);
 const [err,setErr]=useState(''),[starting,setStarting]=useState(false),[refresh,setRefresh]=useState(0);
 const url='/api/books/'+encodeURIComponent(book.id)+'/chapter-graph';
 useEffect(()=>{
  let live=true,timer:ReturnType<typeof setTimeout>|undefined;
  const ctl=new AbortController();let last='';
  async function poll(){
   try{
    const r=await fetch(url,{cache:'no-store',signal:ctl.signal});if(!r.ok)throw Error('Could not check chapter builds.');
    const next:Status=await r.json();if(!live)return;
    setData(next);setErr('');
    const signature=next.builds.filter(b=>b.state==='complete').map(b=>b.chapterId+':'+b.phase).sort().join(',');
    if(last!==signature)onPublished();last=signature;
    timer=setTimeout(poll,next.builds.some(b=>b.state==='running')?1500:8000);
   }catch{if(live){setErr('Could not check chapter builds. Retrying…');timer=setTimeout(poll,4000);}}
  }
  void poll();return()=>{live=false;ctl.abort();clearTimeout(timer);};
 },[url,refresh,onPublished]);
 const selected=data?.builds.find(b=>b.chapterId===chosen);
 const busy=data?.builds.some(b=>b.state==='running');
 async function build(pause=false){
  if(starting||!pause&&(busy||selected?.state==='complete'&&selected.phase!=='Extraction only'))return;
  setStarting(true);setErr('');
  try{
   const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chapterId:chosen,action:pause?'pause':'build'})});
   const result=await r.json();if(!r.ok)throw Error(result.error||'Could not start the chapter.');
   setData(prev=>prev&&({...prev,builds:[...prev.builds.filter(b=>b.chapterId!==chosen),result.build]}));setRefresh(x=>x+1);
  }catch(e){setErr(e instanceof Error?e.message:'Could not start the chapter.');}finally{setStarting(false);}
 }
 const complete=data?.builds.filter(b=>b.state==='complete').length??0;
 return <section className="chapter-graph-builder" aria-label="Build chapter connections">
  <div><strong>Prepare chapter</strong><small>Terra · extract → resolve → review{complete>0?' · '+complete+' built':''}</small></div>
  <label><span className="sr-only">Chapter to build</span><select aria-label="Chapter to build" value={chosen} onChange={e=>choose(e.target.value)}>
   {book.chapters.map(c=><option key={c.id} value={c.id}>{c.title}{data?.builds.some(b=>b.chapterId===c.id&&b.state==='complete')?' · built':''}</option>)}
  </select></label>
  <button className="button button-subtle" onClick={()=>build()} disabled={!data?.configured||starting||busy||selected?.state==='complete'&&selected.phase!=='Extraction only'}>{selected?.phase==='Extraction only'?'Review chapter':selected?.state==='complete'?'Ready':selected?.state==='running'?'Building…':selected?'Resume chapter':'Build chapter'}</button>
  {selected?.state==='running'&&<button className="button button-subtle" onClick={()=>build(true)} disabled={starting}>Pause</button>}
  <small role="status">{err||(!data?'Checking…':selected?
   [selected.state==='complete'?'Ready':selected.state==='paused'?'Interrupted':selected.state==='failed'?'Stopped': selected.phase??'Building',selected.done+'/'+selected.total+' windows',price(selected.usd)+(selected.unpriced?' + unpriced attempts':''),selected.message].filter(Boolean).join(' · '):
   !data.configured?'Set OPENAI_API_KEY in the reader server.':busy?'Another chapter is building.':'Uses the OpenAI API. Your read mark stays where it is.')}</small>
 </section>;
}
