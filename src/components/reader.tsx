'use client';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import Link from 'next/link';
import {ArrowLeft,BookOpen,Check,ChevronLeft,ChevronRight,LoaderCircle,LockKeyhole,Minus,Network,PanelLeft,PanelRight,Plus,Quote,Settings,Shield,ShieldCheck,Users,ZoomIn,ZoomOut,X} from 'lucide-react';
import type {AnalysisJob,BookDetail,ChapterFinding,ContextSnapshot,ReaderProgress,ReaderPreferences,Summary,ZoomLevel} from '@/lib/contracts';
import {DEFAULT_PREFERENCES} from '@/lib/contracts';
import {ReadingSession} from '@/lib/reader/reading-session';
import {api} from '@/lib/client';
import {PageSceneIllustration,PageIllustrationPanel} from '@/components/page-illustration-panel';
import {PeoplePlacesPanel} from '@/components/people-places-panel';
import {KnowledgeReviewPanel} from '@/components/knowledge-review-panel';
import {ChapterGraphBuilder} from '@/components/chapter-graph-builder';
import {ConnectionsGraph,type ConnectionViewState} from '@/components/connections-graph';
import {ReadingHelpPanel} from '@/components/reading-help-panel';
import type {ReaderSelection} from '@/lib/reader/passage-selection';
import {EpubSurface} from '@/components/epub-surface';
import {ParagraphCanvas} from '@/components/paragraph-canvas';
import {HierarchyCanvas} from '@/components/hierarchy-canvas';
import {buildEditorialUnits,buildEditorialParagraphRows} from '@/lib/reader/editorial-units';
import {overviewUnit,childUnits,summaryForUnit,adjacentUnitPosition} from '@/lib/reader/hierarchy';
import {bindReaderKeyboard,bindSemanticPinch,type ReaderCommand} from '@/lib/reader/input-controls';

const zooms:ZoomLevel[]=['text','paragraph','scene','chapter','book'];
const labels=['Full text','Paragraphs','Scene','Chapter','Book'];
type Panel='entities'|'graph'|'settings'|'review'|null;
type ReturnView={fromHelp:boolean;graphPoint:number|null;position:number;cfi:string;zoom:ZoomLevel;panel:Panel;selected:string;scrollTop:number;scrolls:Array<[string,number]>;focusKey:string|null};

export function Reader({id,peopleAt,graphAt,initialGraph=false,previewZoom='chapter'}:{id:string;initialGraph?:boolean;peopleAt?:number;graphAt?:number;previewZoom?:'chapter'|'book'}) {
 const [book,setBook]=useState<BookDetail|null>(null);
 const [snap,setSnap]=useState<ContextSnapshot|null>(null);
 const [err,setErr]=useState('');
 const [busy,setBusy]=useState('');
 const [recoveryJob,setRecoveryJob]=useState<AnalysisJob|null>(null);
 const [pageTurn,setPageTurn]=useState<{prev:()=>void;next:()=>void}>({prev:()=>{},next:()=>{}});
 const [position,setPosition]=useState(1);
 const [cfi,setCfi]=useState('');
 const [readingCutoff,setCutoff]=useState(0);
 const [graphPoint,setGraphPoint]=useState<number|null>(null);
 const [graphSelection,setGraphSelection]=useState('');
 const firstGraphPreview=useRef(graphAt!==undefined);
 const [zoom,setZoom]=useState<ZoomLevel>('text');
 const [prefs,setPrefs]=useState<ReaderPreferences>(DEFAULT_PREFERENCES);
 const [panel,setPanel]=useState<Panel>(initialGraph?'graph':null);
 const [selected,setSelected]=useState('');
 const session=useMemo(()=>new ReadingSession<ReturnView>(peopleAt!==undefined||graphAt!==undefined),[id,peopleAt,graphAt]);
 const visit=useSyncExternalStore(session.subscribe,session.currentVisit,session.currentVisit);
 const viewingEvidence=visit!==null;
 const [line,setLine]=useState<ReaderSelection|null>(null);
 const [help,setHelp]=useState<{position:number;line:ReaderSelection|null;serial:number}|null>(null);
 const helpSerial=useRef(0);
 const helpTrigger=useRef<HTMLElement|null>(null);
 const helpOpen=help!==null&&!viewingEvidence;
 const [singleDrawer,setSingleDrawer]=useState(false);
 useEffect(()=>{
  const media=window.matchMedia('(max-width: 1000px)');
  const update=()=>setSingleDrawer(media.matches);
  update();media.addEventListener('change',update);
  return ()=>media.removeEventListener('change',update);
 },[]);
 const peopleVisible=panel==='entities'&&!(singleDrawer&&(helpOpen||visit?.fromHelp));
 const graphOpen=panel==='graph';
 const graphPreview=graphAt!==undefined;
 const previewing=graphPreview||peopleAt!==undefined;
 const inGraphContext=graphOpen || (viewingEvidence && visit?.panel==='graph');
 const inAidContext=inGraphContext||help!==null||panel==='entities'||panel==='review'||(viewingEvidence&&['entities','review'].includes(visit?.panel??''));
 const [graphVersion,setGraphVersion]=useState(0);
 const refreshGraph=useCallback(()=>setGraphVersion(v=>v+1),[]);
 const aidRange=book?.storyAidsRange?.revision===book?.revision?book?.storyAidsRange:undefined;
 const graphEnd=book?.paragraphCount??0;
 const graphReadThrough=graphPreview?Math.min(readingCutoff,book?.progress.cutoff??0):readingCutoff;
 const graphLimit=Math.min(graphReadThrough,graphEnd);
 const graphChapters=book?.chapters??[];
 const cutoff=(inAidContext||graphPreview) && graphPoint!==null ? Math.min(graphPoint,graphLimit) : readingCutoff;
 const contextScroll=useRef(0);
 const reviewState=useRef({entity:'',event:'',all:false,scroll:0,mode:'entity',connectionOpen:false,drafts:{} as Record<string,Record<string,string>>});
 const graphView=useRef<ConnectionViewState|undefined>(undefined);
 const [graphFrame,setGraphFrame]=useState<number|null>(null);
 const saveGraphView=useCallback((state:ConnectionViewState,frame:number)=>{graphView.current=state;setGraphFrame(frame)},[]);
 const aidThrough=graphOpen?Math.min(cutoff,graphFrame??cutoff):cutoff;
 const saveContextScroll=useCallback((value:number)=>{contextScroll.current=value},[]);
 const [returnRestoration,setReturnRestoration]=useState<ReturnView|null>(null);
 const [boundary,setBoundary]=useState(false);
 const [cachedSummaries,setCachedSummaries]=useState<Array<{cutoff:number;revision:number;summary:Summary}>>([]);
 const [pagePositions,setPagePositions]=useState<number[]>([]);
 const [preparingPage,setPreparingPage]=useState(false);
 const [pendingPage,setPendingPage]=useState<{key:string;cutoff:number;revision:number;target:number}|null>(null);
 const readerAlive=useRef(true);
 const pageRequest=useRef(0);
 const pageRequestActive=useRef(false);
 const requestSerial=useRef(0);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [preparingOverview,setPreparingOverview]=useState(false);
 const overviewRequest=useRef(0);
 const overviewAbort=useRef<AbortController|null>(null);
 const overviewActive=useRef(false);
 const pollingJob=useRef(false);
 const pendingPatch=useRef<{progress:Partial<ReaderProgress>;preferences:Partial<ReaderPreferences>}>({progress:{},preferences:{}});
 const latestCutoff=useRef(0);
 const latestRevision=useRef(0);
 const reviewActive=useRef(false);
 const latestBookId=useRef(id);
 latestBookId.current=id;
 const readingBody=useRef<HTMLDivElement>(null);
 const latestCommand=useRef<(command:ReaderCommand)=>boolean>(()=>false);
 latestCutoff.current=cutoff;
 latestRevision.current=book?.revision||0;
 const pageKey=pagePositions.join(',');
 const latestPageKey=useRef(pageKey);
 latestPageKey.current=pageKey;
 const pageParagraphs=useMemo(()=>book?.paragraphs.filter(paragraph=>pagePositions.includes(paragraph.position))||[],[book,pageKey]);
 useEffect(()=>{pageRequest.current++;pageRequestActive.current=false;setPreparingPage(false);setPendingPage(null)},[id,cutoff,book?.revision,pageKey]);
 useEffect(()=>{readerAlive.current=true;return()=>{readerAlive.current=false;pageRequest.current++}},[]);

 const load=useCallback(async()=>{
  try {
   const {book:loaded}=await api.book(id);
   if(!readerAlive.current)return;
   setBook(loaded);
   const requested=graphAt??peopleAt;
   const preview=requested===undefined?undefined:Math.min(loaded.paragraphCount,requested);
   const initialCutoff=preview===undefined?loaded.progress.cutoff:Math.min(preview,loaded.progress.cutoff);
   setPosition(preview===undefined?loaded.progress.position:Math.max(1,initialCutoff));
   setCfi(preview===undefined?(loaded.progress.cfi||''):'');
   setCutoff(graphAt!==undefined?loaded.progress.cutoff:initialCutoff);
   setZoom(preview===undefined?loaded.progress.zoom:peopleAt!==undefined&&!loaded.preparedOnly?'text':previewZoom);
   if(graphAt!==undefined){setGraphPoint(initialCutoff);setPanel('graph')}
   else if(preview!==undefined)setPanel('entities');
   setPrefs(loaded.preferences);
   setErr('');
  } catch(error) {
   setErr(error instanceof Error?error.message:'Could not open this book');
  }
 },[id,peopleAt,graphAt,previewZoom]);

 // Share newly reached pages without changing another tab's reading position.
 const markChannel=useRef<BroadcastChannel|null>(null);
 useEffect(()=>{
  if(typeof BroadcastChannel==='undefined')return;
  const channel=new BroadcastChannel('reader-mark:'+id);
  markChannel.current=channel;
  channel.onmessage=({data})=>{
   if(!Number.isSafeInteger(data)||data<0)return;
   if(!previewing)setCutoff(previous=>Math.max(previous,data));
   setBook(previous=>previous&&data>previous.progress.cutoff?{...previous,progress:{...previous.progress,cutoff:data}}:previous);
  };
  return()=>{channel.close();markChannel.current=null;};
 },[id,previewing]);
 const pendingSave=useRef<Promise<unknown>>(Promise.resolve());
 const flushProgress=useCallback(()=>{
  if(timer.current)clearTimeout(timer.current);
  timer.current=null;
  const patch=pendingPatch.current;
  if(!Object.keys(patch.progress).length&&!Object.keys(patch.preferences).length)return pendingSave.current;
  pendingPatch.current={progress:{},preferences:{}};
  const sent=pendingSave.current.catch(()=>{}).then(()=>api.update(id,patch.progress,patch.preferences));
  if(typeof patch.progress.cutoff==='number')void sent.then(saved=>markChannel.current?.postMessage(saved.progress.cutoff)).catch(()=>{});
  pendingSave.current=sent;
  sent.catch(error=>{if(readerAlive.current)setErr(error.message)});
  return sent;
 },[id]);
 useEffect(()=>{void load()},[load]);
 useEffect(()=>{
  if(!book)return;
  const serial=++requestSerial.current;
  const controller=new AbortController();
  // A build-status refresh may arrive just after returning from evidence. Keep
  // eligible context mounted so its restored scroll and focus survive the fetch.
  setSnap(previous=>previous?.bookId===id&&previous.cutoff===cutoff&&previous.revision===book.revision?previous:null);
  // Save a newly read page before asking the server for context up to that page.
  flushProgress().then(()=>api.context(id,cutoff,controller.signal)).then(snapshot=>{
   if(controller.signal.aborted||serial!==requestSerial.current||snapshot.cutoff!==latestCutoff.current||snapshot.bookId!==id)return;
   setSnap(snapshot);
   setRecoveryJob(snapshot.job?.recoveryRequired||snapshot.job?.resumeAvailable?snapshot.job:null);
   if(firstGraphPreview.current && snapshot.storyGraph){
    firstGraphPreview.current=false;
    // Begin the trial on a pair with a history the reader can already explore.
    const [pair]=snapshot.storyGraph.edges.toSorted((a,b)=>b.history.length-a.history.length);
    if(pair)setGraphSelection(pair.id);
   }
   if(snapshot.job&&!snapshot.job.resumeAvailable&&['queued','running'].includes(snapshot.job.status))pollJob(cutoff);
  }).catch(error=>{
   if(error.name!=='AbortError')setErr(error.message);
  });
  return()=>controller.abort();
 },[id,cutoff,book?.revision,graphVersion,flushProgress]);
 useEffect(()=>{
  const onVisibility=()=>{if(document.visibilityState==='hidden')flushProgress()};
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('pagehide',flushProgress);
  return ()=>{
   document.removeEventListener('visibilitychange',onVisibility);
   window.removeEventListener('pagehide',flushProgress);
   flushProgress();
  };
 },[flushProgress]);
 const persist=useCallback((progress:Partial<ReaderProgress>={},preferences:Partial<ReaderPreferences>={})=>{
  if(!book)return;
  progress=session.progressToSave(progress);
  if(!Object.keys(progress).length&&!Object.keys(preferences).length)return;
  pendingPatch.current={
   progress:{...pendingPatch.current.progress,...progress},
   preferences:{...pendingPatch.current.preferences,...preferences},
  };
  if(timer.current)clearTimeout(timer.current);
  timer.current=setTimeout(flushProgress,250);
 },[book,session,flushProgress]);

 useEffect(()=>{
  if(!returnRestoration||viewingEvidence)return;
  let frame=0,attempts=0;
  const restore=()=>{
   let pending=false;
   for(const [selector,top] of returnRestoration.scrolls){
    const el=document.querySelector<HTMLElement>(selector);
    if(!el){pending=true;continue;}el.scrollTop=top;
    if(top>0&&Math.abs(el.scrollTop-top)>2)pending=true;
   }
   const key=returnRestoration.focusKey;
   if(key){const el=Array.from(document.querySelectorAll<HTMLElement>('[data-aid-trigger]')).find(el=>el.dataset.aidTrigger===key);if(el)el.focus({preventScroll:true});else pending=true;}
   if(pending){if(attempts++<40)frame=requestAnimationFrame(restore);}else setReturnRestoration(null);
  };
  frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);
 },[returnRestoration,viewingEvidence,panel,snap,zoom]);

 const updateCutoff=(value:number)=>{
  setLine(null);setHelp(null);
  const {cutoff:next,restore}=session.changeReadMark(value,previewing?(book?.progress.cutoff??0):(book?.paragraphCount??0));
  if(restore){setPosition(restore.position);setCfi(restore.cfi);setZoom(restore.zoom);}
  setReturnRestoration(null);graphView.current=undefined;
  latestCutoff.current=next;
  setCachedSummaries([]);
  if(next!==cutoff)setSnap(null);
  if(inAidContext||graphPreview)setGraphPoint(next);
  setCutoff(next);
  persist({cutoff:next});
 };
 const movePosition=(value:number,nextCfi:string)=>{
  if(helpOpen)setHelp(null);setLine(null);
  const next=Math.max(1,Math.min(book?.paragraphCount||1,value));
  setPosition(next);
  if(nextCfi)setCfi(nextCfi);
  const progress:Partial<ReaderProgress>={position:next,cfi:nextCfi};
  persist(progress);
 };
 const setPreference=<K extends keyof ReaderPreferences>(key:K,value:ReaderPreferences[K])=>{
  setPrefs(current=>({...current,[key]:value}));
  persist({}, {[key]:value});
 };
 const changeZoom=(next:ZoomLevel)=>{
  if(next===zoom)return;
  if(helpOpen)setHelp(null);setLine(null);
  setZoom(next);
  persist({zoom:next});
  if(next==='paragraph')void preparePageSummaries();

 };
 const runCommand=(command:ReaderCommand):boolean=>{
  if(!book)return false;
  if(command==='dismiss'){
   if(!helpOpen&&!panel&&!boundary)return false;
   if(helpOpen)closeHelp();else setPanel(null);setBoundary(false);return true;
  }
  if(helpOpen){closeHelp();}
  if(boundary||panel==='settings'||panel==='graph')return false;
  if(command==='previous'||command==='next'){
   if(!viewingEvidence){setGraphPoint(null);setReturnRestoration(null);}
   const delta=command==='previous'?-1:1;
   if(zoom==='text'||zoom==='paragraph')pageTurn[delta<0?'prev':'next']();
   else {const next=adjacentUnitPosition(book,zoom,position,delta);if(next===null)return false;navigateParagraph(next)}
  } else if(command==='full-text')changeZoom('text');
  else changeZoom(zooms[Math.max(0,Math.min(zooms.length-1,zooms.indexOf(zoom)+(command==='zoom-out'?1:-1)))]);
  return true;
 };
 latestCommand.current=runCommand;
 useEffect(()=>{
  if(!book)return;
  return bindReaderKeyboard(window,command=>latestCommand.current(command));
 },[book?.id]);
 useEffect(()=>{
  if(!readingBody.current||panel==='graph')return;
  return bindSemanticPinch(readingBody.current,command=>{latestCommand.current(command)});
 },[book?.id,panel==='graph']);
 const overview=useMemo(()=>book&&!graphOpen&&zoom!=='text'&&zoom!=='paragraph'?overviewUnit(book,zoom,position,cutoff):null,[book,graphOpen,zoom,position,cutoff]);
 const overviewKey=overview?`${id}:${book?.revision}:${cutoff}:${overview.level}:${overview.start}:${overview.end}:${prefs.layered}`:'';
 const latestOverviewKey=useRef(overviewKey);
 latestOverviewKey.current=overviewKey;
 const visibleSnap=book&&snap&&snap.cutoff===cutoff&&snap.revision===book.revision?snap:null;
 const allSummaries=useMemo(()=>[
  ...(visibleSnap?.summaries||[]),
  ...cachedSummaries.filter(item=>item.cutoff===cutoff&&item.revision===book?.revision&&!visibleSnap?.summaries.some(summary=>summary.level===item.summary.level&&summary.start===item.summary.start&&summary.end===item.summary.end)).map(item=>item.summary),
 ].filter(item=>item.revision===book?.revision&&item.availableThrough<=cutoff&&item.end<=cutoff&&item.evidence.every(evidence=>evidence.position<=cutoff)),[visibleSnap,cachedSummaries,cutoff,book?.revision]);
 const pageSummaries=useMemo(()=>allSummaries.filter(item=>item.level==='paragraph'),[allSummaries]);
 const editorialUnits=useMemo(()=>buildEditorialUnits(book?.paragraphs||[]),[book?.paragraphs]);
 const pageRows=useMemo(()=>buildEditorialParagraphRows(pageParagraphs,pageSummaries,cutoff,book?.revision,editorialUnits),[pageParagraphs,pageSummaries,cutoff,book?.revision,editorialUnits]);
 const chapterReview=overview?.level==='chapter'&&!overview.partial?visibleSnap?.chapterReviews?.find(review=>review.chapterId===overview.key&&review.start===overview.start&&review.end===overview.end&&review.end<=cutoff):undefined;

 async function reviewFinding(findingId:string,decision:ChapterFinding['decision']) {
  if(!book||!chapterReview)throw new Error('This review is no longer available at your reading point.');
  if(reviewActive.current)throw new Error('A review is still saving. Try again in a moment.');
  const requestedCutoff=cutoff,requestedRevision=book.revision,requestedId=id;
  reviewActive.current=true;
  // A preparation response that started before this decision must not restore the old recap.
  requestSerial.current++;
  overviewRequest.current++;overviewAbort.current?.abort();overviewActive.current=false;setPreparingOverview(false);
  try {
   const snapshot=await api.review(id,chapterReview.chapterId,findingId,requestedCutoff,requestedRevision,decision);
   if(!readerAlive.current||latestBookId.current!==requestedId||latestCutoff.current!==requestedCutoff||latestRevision.current!==requestedRevision)return;
   if(snapshot.bookId!==requestedId||snapshot.cutoff!==requestedCutoff||snapshot.revision!==requestedRevision)return;
   requestSerial.current++;
   overviewRequest.current++;overviewAbort.current?.abort();overviewActive.current=false;setPreparingOverview(false);
   setCachedSummaries([]);
   setSnap(snapshot);
  } finally {reviewActive.current=false}
 }

 async function prepareOverview() {
  if(!book||book.preparedOnly||!overview||overviewActive.current||reviewActive.current)return;
  const key=overviewKey, requestedCutoff=cutoff, requestedRevision=book.revision;
  const serial=++overviewRequest.current;
  const controller=new AbortController();
  overviewAbort.current=controller;
  const current=()=>readerAlive.current&&serial===overviewRequest.current&&latestOverviewKey.current===key&&!controller.signal.aborted;
  overviewActive.current=true;setPreparingOverview(true);
  try {
   if(book.analysisThrough<overview.end){
    const {job}=await api.analyze(id,overview.end);
    if(current()&&job)pollJob(requestedCutoff);
    return;
   }
   const children=childUnits(book,overview,allSummaries);
   const units=[...children,overview,...(prefs.layered?children.flatMap(child=>childUnits(book,child,allSummaries)):[])];
   let available=allSummaries;
   let requests=0;
   for(const unit of units){
    if(!current())break;
    if(summaryForUnit(available,unit,requestedRevision))continue;
    if(requests++>=12)break;
    const result=await api.summary(id,unit.level,unit.start,unit.end,requestedCutoff,controller.signal);
    if(!current())break;
    if(result.error){setErr(result.error);break}
    if(result.summary){
     const ready=result.summary;
     available=[...available,ready];
     setCachedSummaries(items=>[...items.filter(item=>item.summary.id!==ready.id),{cutoff:requestedCutoff,revision:requestedRevision,summary:ready}]);
    }
    if(result.job){pollJob(requestedCutoff);break}
   }
   // The service may have checkpointed additional children while preparing a parent.
   if(current()){
    const snapshot=await api.context(id,requestedCutoff,controller.signal);
    if(current()&&snapshot.revision===requestedRevision)setSnap(snapshot);
   }
  } catch(error){if(current())setErr(error instanceof Error?error.message:'Summaries are not ready')}
  finally {if(current()){overviewActive.current=false;setPreparingOverview(false)}}
 }
 useEffect(()=>{
  overviewRequest.current++;overviewAbort.current?.abort();overviewActive.current=false;setPreparingOverview(false);
  if(!previewing&&overview&&visibleSnap)void prepareOverview();
  return()=>{overviewRequest.current++;overviewAbort.current?.abort();overviewActive.current=false};
 },[overviewKey,Boolean(visibleSnap),book?.analysisThrough]);

 async function preparePageSummaries() {
  if(!book||book.preparedOnly||pageRequestActive.current)return;
  const eligible=pageParagraphs.filter(paragraph=>paragraph.position<=cutoff);
  const missing=eligible.filter(paragraph=>!pageSummaries.some(item=>item.start===paragraph.position&&item.end===paragraph.position));
  if(!missing.length)return;
  const requestedCutoff=cutoff, requestedRevision=book.revision, requestedPage=pageKey;
  const serial=++pageRequest.current;
  const current=()=>readerAlive.current&&serial===pageRequest.current&&latestCutoff.current===requestedCutoff&&latestRevision.current===requestedRevision&&latestPageKey.current===requestedPage;
  pageRequestActive.current=true;setPreparingPage(true);
  try {
   const target=eligible.at(-1)!.position;
   if(book.analysisThrough<target){
    const {job}=await api.analyze(id,target);
    if(current()&&job){setPendingPage({key:requestedPage,cutoff:requestedCutoff,revision:requestedRevision,target});pollJob(requestedCutoff)}
    return;
   }
   // Reuse compiled synopses and fill the visible page's missing ones sequentially.
   for(const paragraph of missing){
    if(!current())break;
    const result=await api.summary(id,'paragraph',paragraph.position,paragraph.position,requestedCutoff);
    if(!current())break;
    if(result.error){setErr(result.error);break}
    if(result.summary){
     const ready=result.summary;
     setCachedSummaries(items=>[...items.filter(item=>item.summary.id!==ready.id),{cutoff:requestedCutoff,revision:requestedRevision,summary:ready}]);
    }
    if(result.job){setPendingPage({key:requestedPage,cutoff:requestedCutoff,revision:requestedRevision,target});pollJob(requestedCutoff);break}
   }
  } catch(error){
   if(current())setErr(error instanceof Error?error.message:'Page summaries are not ready');
  } finally {
   if(current()){pageRequestActive.current=false;setPreparingPage(false)}
  }
 }
 useEffect(()=>{
  if(!pendingPage||pendingPage.key!==pageKey||pendingPage.cutoff!==cutoff||pendingPage.revision!==book?.revision)return;
  if(visibleSnap&&visibleSnap.analysisThrough>=pendingPage.target&&book.analysisThrough>=pendingPage.target&&!pollingJob.current){
   setPendingPage(null);void preparePageSummaries();
  }
 },[pendingPage,pageKey,cutoff,book?.revision,book?.analysisThrough,visibleSnap]);

 async function pollJob(requestedCutoff=cutoff) {
  if(!book||pollingJob.current)return;
  pollingJob.current=true;
  let attempts=0;
  const poll=async()=>{
   if(!readerAlive.current)return;
   try {
    const {job}=await api.job(id);
    if(!readerAlive.current)return;
    if(!job){pollingJob.current=false;setBusy('');return}
    setRecoveryJob(job.recoveryRequired||job.resumeAvailable?job:null);
    if(job.resumeAvailable){pollingJob.current=false;setBusy('');return}
    if(job.status==='completed'||job.status==='failed'||job.status==='cancelled'){
     pollingJob.current=false;
     setBusy('');
     if(job.status!=='completed')setPendingPage(null);
     if(job.status==='failed')setErr(job.error||'Analysis failed');
     const {book:updated}=await api.book(id);
     if(!readerAlive.current)return;
     setBook(updated);
     if(latestCutoff.current===requestedCutoff){
      latestRevision.current=updated.revision;
      const snapshot=await api.context(id,requestedCutoff);
      if(!readerAlive.current)return;
      if(snapshot.cutoff===requestedCutoff&&snapshot.revision===updated.revision&&latestCutoff.current===requestedCutoff)setSnap(snapshot);
     }
     return;
    }
    setBusy(`Preparing through paragraph ${job.completedThrough} of ${job.target}…`);
    if(attempts++<180)setTimeout(poll,1300);
    else{pollingJob.current=false;setBusy('')}
   } catch(error) {
    if(!readerAlive.current)return;
    pollingJob.current=false;
    setBusy('');
    setErr(error instanceof Error?error.message:'Could not check analysis');
   }
  };
  void poll();
 }

 async function cancel() {
  try {const {job}=await api.cancel(id);setRecoveryJob(job?.recoveryRequired?job:null);setBusy('')}
  catch(error){setErr(error instanceof Error?error.message:'Could not stop analysis')}
 }
 async function retryAnalysis() {
  if(!recoveryJob)return;
  try {
   const {job}=await api.analyze(id,recoveryJob.target,recoveryJob.recoveryRequired===true);
   setRecoveryJob(job.recoveryRequired||job.resumeAvailable?job:null);setErr('');
   if(!job.recoveryRequired&&!job.resumeAvailable)void pollJob();
  } catch(error){setErr(error instanceof Error?error.message:'Could not retry analysis')}
 }
 if(!book)return <main className="reader-loading"><BookOpen size={24}/>{err?<><p>{err}</p><Link href="/">Back to library</Link></>:<p>Opening your book…</p>}</main>;
 const previousUnit=zoom==='text'||zoom==='paragraph'?null:adjacentUnitPosition(book,zoom,position,-1);
 const nextUnit=zoom==='text'||zoom==='paragraph'?null:adjacentUnitPosition(book,zoom,position,1);
 const chapter=book.chapters.find(c=>c.start<=position&&c.end>=position), currentPage=book.pages.find(p=>p.start<=position&&p.end>=position);
 const markThrough=(zoom==='text'||zoom==='paragraph')?(pagePositions.at(-1)||position):position;
 const resumePosition=previewing?book.progress.position:(visit?.position??position);
 const readingPage=!previewing&&!viewingEvidence&&!inGraphContext&&(zoom==='text'||zoom==='paragraph');
 function onVisibleParagraphs(positions:number[]){
  setPagePositions(previous=>previous.join(',')===positions.join(',')?previous:positions);
  const end=positions.at(-1);
  if(!readingPage||session.currentVisit()||end===undefined||end<=readingCutoff)return;
  setCutoff(previous=>Math.max(previous,end));
  persist({cutoff:end});
 }
 function openHelp(selection:ReaderSelection|null){
  if(viewingEvidence)return;
  helpTrigger.current=selection?null:document.activeElement as HTMLElement|null;
  if(selection)setCfi(selection.cfi); // Transient layout anchor; leave the saved bookmark alone.
  setHelp({serial:++helpSerial.current,position:selection?.position??(graphPoint!==null?Math.min(graphPoint,graphLimit)||1:position),line:selection});
  if(panel!=='entities')setPanel(null);
  setLine(null);
 }
 function closeHelp(){
  setHelp(null);setLine(null);
  requestAnimationFrame(()=>{const trigger=helpTrigger.current; if(trigger?.isConnected)trigger.focus({preventScroll:true});
    else document.querySelector<HTMLIFrameElement>('.epub-viewport iframe')?.focus({preventScroll:true});});
 }
 function jump(p:number){if(p>cutoff)return;setHelp(null);const target=Math.max(1,Math.min(book?.paragraphCount||1,p));setCfi('');setPosition(target);setZoom('text');persist({position:target,zoom:'text',cfi:''});setPanel(null);setSelected('')}
 function openEvidence(p:number,frame?:number,fromHelp=false){
  const target=session.followCitation(p,Math.min(cutoff,frame??cutoff,book?.paragraphCount??0),()=>({
   fromHelp,graphPoint,position:frame!==undefined&&graphPreview?Math.max(1,frame):position,cfi,zoom,panel,selected,
   scrollTop:document.querySelector('.people-places-panel')?.scrollTop??contextScroll.current,
   scrolls:['.hierarchy-canvas','.paragraph-canvas','.reading-column','.connection-detail','.knowledge-review-panel','.reading-help-panel'].flatMap(selector=>{const el=document.querySelector<HTMLElement>(selector);return el?[[selector,el.scrollTop] as [string,number]]:[]}),
   focusKey:(document.activeElement as HTMLElement|null)?.dataset.aidTrigger??null
  }));
  if(!target)return;
  if(frame!==undefined)scrubGraph(frame);
  setLine(null);setCfi(target.cfi);setPosition(target.position);setZoom(target.zoom);
  if(!fromHelp){setPanel(null);setSelected('');}
 }
 function backToReading(){
  const saved=session.returnFromCitation();if(!saved)return;
  setGraphPoint(saved.graphPoint);setPosition(saved.position);setCfi(saved.cfi);setZoom(saved.zoom);setPanel(saved.panel);setSelected(saved.selected);contextScroll.current=saved.scrollTop;setReturnRestoration(saved);
 }
 function navigateParagraph(p:number){setCfi('');setPosition(p);persist({position:p,cfi:''})}
 function zoomInto(p:number,level:ZoomLevel){if(p>cutoff)return;setHelp(null);setCfi('');setPosition(p);setZoom(level);persist({position:p,zoom:level,cfi:''})}
 function choosePanel(next:Panel){
  setLine(null);setReturnRestoration(null);
  if(next==='entities'&&singleDrawer&&helpOpen){setHelp(null);setPanel('entities');return;}
  if(next!=='entities')setHelp(null);
  const view=graphView.current;
  const displayed=view?.run?view.run.steps[view.run.index]:view?.point;
  if(graphOpen&&displayed!==undefined)setGraphPoint(Math.min(displayed,graphLimit));
  if(next==='graph'&&!graphOpen){
   if(view&&view.cap===graphLimit&&(graphPoint===view.point||graphPoint===displayed))setGraphPoint(view.point);
   else if(graphPoint===null)setGraphPoint(Math.min(markThrough,readingCutoff));
  }
  setPanel(panel===next?null:next);
 }
 function showConnections(entityId:string){
  const point=Math.min(cutoff,graphLimit);
  setGraphPoint(point);setGraphSelection('');
  graphView.current={point,cap:graphLimit,focus:entityId,page:0,start:Math.max(0,(book?.chapters.find(c=>c.start<=point&&c.end>=point)?.start??1)-1),run:null};
  setHelp(null);setPanel('graph');
 }
 function showEntityDetails(entityId:string,frame?:number){
  if(!visibleSnap?.peoplePlaces?.cards.some(c=>c.id===entityId))return;
  setGraphPoint(Math.min(frame??cutoff,graphLimit));setSelected(entityId);contextScroll.current=0;setPanel('entities');
 }
 function scrubGraph(value:number){
  const point=Math.max(0,Math.min(graphLimit,value));
  if(point===cutoff)return;
  latestCutoff.current=point;
  setGraphPoint(point);
  if(graphPreview){
   setPosition(Math.max(1,point));setCfi('');
  }
 }
 function Markers(){
  return <div className="boundary-inline">
   <button className="boundary-trigger" onClick={()=>setBoundary(value=>!value)} aria-expanded={boundary} aria-label={`Reading aids through paragraph ${aidThrough}`} title={`Reading aids cover through paragraph ${aidThrough}`}>
    <Shield size={15}/><LockKeyhole size={11}/><span>Paragraph {aidThrough}</span>
   </button>
  </div>;
 }

 return (
  <main className={`reader-app theme-${prefs.theme} ${graphOpen?'showing-connections':''} ${prefs.animate?'':'no-motion'}`} data-font={prefs.font} style={{'--reader-size':`${prefs.size}px`} as React.CSSProperties}>
   <header className="reader-header">
    <Link href="/" className="back-library" aria-label="Back to library"><ArrowLeft size={18}/></Link>
    <div className="reader-bookmark">
     <span className="reader-book-icon"><BookOpen size={18}/></span>
     <div className="reader-title-wrap">
      <div className="reader-title-line"><strong title={book.title}>{book.title}</strong>
      {book.isSample&&<span className="sample-tag">SAMPLE BOOK</span>}</div>
      <div className="reader-location"><span className="location-label">{chapter?.title||'Reading'} · {currentPage?.label||`paragraph ${position}`}</span> <Markers/></div>
     </div>
    </div>
    <div className="header-actions">
     {graphOpen&&(graphPreview?<Link className="button button-subtle graph-back" href={`/books/${id}`}><BookOpen size={16}/> Back to book</Link>:<button className="button button-subtle graph-back" onClick={()=>choosePanel('graph')}><BookOpen size={16}/> Back to book</button>)}
     <button className={`icon-button ${peopleVisible?'active':''}`} onClick={()=>choosePanel('entities')} aria-label="Toggle context" aria-pressed={peopleVisible} title="People, places and objects"><Users size={18}/></button>
     <button className={`icon-button ${panel==='graph'?'active':''}`} onClick={()=>choosePanel('graph')} aria-label="Show story connections" aria-pressed={panel==='graph'} title="Connections"><Network size={18}/></button>
     <button className={`icon-button ${panel==='review'?'active':''}`} onClick={()=>choosePanel('review')} aria-label="Review and correct knowledge" aria-pressed={panel==='review'} title="Review & correct"><Check size={18}/></button>
     <button className={`icon-button ${panel==='settings'?'active':''}`} onClick={()=>choosePanel('settings')} aria-label="Reading settings" aria-pressed={panel==='settings'} title="Reading settings"><Settings size={18}/></button>
    </div>
    {boundary&&<div className="boundary-popover">
     <div className="popover-title"><ShieldCheck size={17}/> Reading progress <button onClick={()=>setBoundary(false)} aria-label="Close boundary controls"><X size={15}/></button></div>
     <p>Resume at paragraph <strong>{resumePosition}</strong>. {previewing?'This preview keeps your saved place.':'Your place is saved automatically.'}</p>
     <p>{previewing?'Previewing here keeps your reading progress unchanged.':'Reading aids follow the furthest page you’ve opened.'}</p>
     {previewing&&<label>Preview through
      <select value={readingCutoff} onChange={event=>updateCutoff(Number(event.target.value))}>
       <option value={0}>Nothing marked yet</option>
       {book.paragraphs.filter(paragraph=>paragraph.position<=Math.min(previewing?book.progress.cutoff:book.paragraphCount,Math.max(markThrough,readingCutoff))).map(paragraph=><option key={paragraph.id} value={paragraph.position}>Paragraph {paragraph.position}</option>)}
      </select>
     </label>}
    </div>}
   </header>
   {!graphOpen&&<div className="reader-controls">
    <div className="left-controls">
     <button className={`icon-button ${helpOpen?'active':''}`} aria-pressed={helpOpen} disabled={viewingEvidence} aria-label="Toggle reading help" title="Reading help · I lost the thread" onClick={()=>helpOpen?closeHelp():openHelp(null)}><PanelLeft size={17}/></button>
     <button className={`icon-button ${peopleVisible?'active':''}`} aria-pressed={peopleVisible} aria-label="Toggle context panel" title="Toggle context" onClick={()=>choosePanel('entities')}><PanelRight size={17}/></button>
     <span className="control-divider"/><span className="control-label">Story detail</span>
    </div>
    <div className="zoom-control">
     <button className="icon-button" onClick={()=>runCommand('zoom-out')} aria-label="Zoom out" aria-keyshortcuts="-" title="Zoom out (−)" disabled={zoom==='book'}><ZoomOut size={17}/></button>
     <input type="range" min="0" max="4" step="1" value={zooms.length-1-zooms.indexOf(zoom)} aria-label="Story detail" aria-valuetext={labels[zooms.indexOf(zoom)]} onChange={event=>changeZoom(zooms[zooms.length-1-Number(event.target.value)])}/>
     <button className="icon-button" onClick={()=>runCommand('zoom-in')} aria-label="Zoom in" aria-keyshortcuts="+" title="Zoom in (+)" disabled={zoom==='text'}><ZoomIn size={17}/></button>
     <output>{labels[zooms.indexOf(zoom)]}</output>
    </div>
   </div>}
  <div className={`reader-layout ${!graphOpen?'reading-spread':''}`}>
   {help&&book.id===id&&
    <ReadingHelpPanel key={JSON.stringify([id,cutoff,book.revision,visibleSnap?.knowledgeVersion??0,graphVersion,help.serial])}
      hidden={!helpOpen} id={id} context={{position:help.position,cutoff,revision:book.revision,knowledgeVersion:visibleSnap?.knowledgeVersion??0,selection:help.position<=cutoff?help.line?.offsets:undefined}}
      beforeRequest={flushProgress} onClose={closeHelp} onEvidence={p=>openEvidence(p,undefined,true)}/>}
   <section className="reading-column" aria-label="Book text">
    {viewingEvidence&&<div className="evidence-return" role="status"><span>Paragraph {position}</span><button className="button button-subtle" onClick={backToReading}><ArrowLeft size={14}/> {visit?.fromHelp?'Back to reading help':visit?.panel==='review'?'Back to review':visit?.panel==='graph'?'Back to connections':visit?.panel==='entities'?'Back to People & places':'Back to reading'}</button></div>}
    {graphOpen&&<ChapterGraphBuilder key={id} book={book} position={position} onPublished={refreshGraph}/>}
    {graphOpen ? (visibleSnap && !visibleSnap.storyGraph
     ? <StoryGraph snap={visibleSnap} cutoff={cutoff} onJump={openEvidence}/>
     : <ConnectionsGraph initialViewState={graphView.current} onViewStateChange={saveGraphView} onEntityDetails={showEntityDetails} detailEntityIds={visibleSnap?.peoplePlaces?.cards.map(c=>c.id)} replaySource={visibleSnap?.graphReplay} graph={visibleSnap?.storyGraph} cards={visibleSnap?.graphCards??visibleSnap?.peoplePlaces?.cards} point={cutoff} paragraphCount={graphEnd}
        coverage={visibleSnap?.graphCards?undefined:aidRange} readThrough={graphReadThrough} chapters={graphChapters}
        onPointChange={scrubGraph} onEvidence={openEvidence} selection={graphSelection} onSelect={setGraphSelection} preview={graphPreview} readerHref={`/books/${id}`}/>) : <>
     <div className="reader-gesture-body" ref={readingBody}>
     <div className={zoom==='text'?'epub-source-layer':'epub-source-layer is-concealed'} aria-hidden={zoom!=='text'} inert={zoom!=='text'}>
      {/* The source banner and side panel change the EPUB's column geometry. Start a fresh
          layout at the requested anchor in each direction, before measuring the page. */}
      <EpubSurface key={book.id+(viewingEvidence?':source':':reading')} book={book} position={position} cfi={cfi} preferences={prefs} readingPage={readingPage} onSelection={selection=>{
        if(viewingEvidence)return;
        if(selection&&helpOpen&&selection.cfi===help?.line?.cfi&&selection.offsets.end===help?.line?.offsets.end){setLine(null);return;}
        setLine(selection);
        if(selection&&helpOpen)
          setHelp({serial:++helpSerial.current,position:selection.position,line:null});
      }} onPageTurn={setPageTurn} onCommand={runCommand} onVisibleParagraphs={onVisibleParagraphs} onPosition={(nextPosition,nextCfi)=>{if(zoom==='text'||zoom==='paragraph')movePosition(nextPosition,nextCfi)}}/>
     {line && zoom==='text' && !viewingEvidence && line.position<=Math.min(cutoff,graphPoint??cutoff) &&
      <button className="selection-explain button button-subtle" style={{left:Math.max(8,Math.min(window.innerWidth-82,line.x)),top:Math.max(8,Math.min(window.innerHeight-46,line.y+4))}}
        onMouseDown={event=>event.preventDefault()} onClick={()=>openHelp(line)}>Explain</button>}
     </div>
     {zoom==='paragraph'?<ParagraphCanvas key={`${id}:${pageKey}`} paragraphs={pageParagraphs} rows={pageRows} sourceParagraphs={book.paragraphs} revision={book.revision} summaries={pageSummaries} cutoff={cutoff} layered={prefs.layered} busy={preparingPage||Boolean(busy)} onJump={paragraph=>{setHelp(null);setCfi('');setPosition(paragraph);setZoom('text');persist({position:paragraph,zoom:'text',cfi:''})}} onPrepare={()=>void preparePageSummaries()}/>:zoom!=='text'&&(
     <HierarchyCanvas key={overviewKey} book={book} unit={overview} summaries={allSummaries} layered={prefs.layered} busy={preparingOverview||Boolean(busy)} onZoom={zoomInto} onPrepare={()=>void prepareOverview()} review={chapterReview} onReview={reviewFinding} onJump={jump}/>
     )}
     </div>
     {!viewingEvidence&&<PageSceneIllustration book={book} position={position} cutoff={readingCutoff} beforeGenerate={flushProgress} onEvidence={e=>openEvidence(e.position)}/>}
     <footer className="page-turn">
      <button className="button button-subtle" onClick={()=>runCommand('previous')} aria-keyshortcuts="ArrowLeft PageUp" title="Previous page (←)" disabled={zoom!=='text'&&zoom!=='paragraph'&&previousUnit===null}><ChevronLeft size={16}/> Previous</button>
      <span>{currentPage?.label||`Paragraph ${position}`} <span className="turn-sep">·</span> {zoom==='paragraph'&&pagePositions.length>1?`Paragraphs ${pagePositions[0]}–${pagePositions.at(-1)}`:`Paragraph ${position}`}</span>
      <button className="button button-subtle" onClick={()=>runCommand('next')} aria-keyshortcuts="ArrowRight PageDown" title="Next page (→)" disabled={zoom!=='text'&&zoom!=='paragraph'&&nextUnit===null}>Next <ChevronRight size={16}/></button>
     </footer>
    </>}
   </section>
   <div className="people-slot" hidden={!peopleVisible}>
   {panel==='entities'&&(visibleSnap?.peoplePlaces?<PeoplePlacesPanel onHelp={viewingEvidence?undefined:()=>openHelp(null)} onCorrect={entityId=>{reviewState.current.entity=entityId;setHelp(null);setPanel('review')}} renderIllustrations={card=><PageIllustrationPanel key={card.id+':'+(visibleSnap?.knowledgeVersion??0)} book={book} position={position} cutoff={cutoff} entity={card} beforeGenerate={flushProgress} onEvidence={e=>openEvidence(e.position)}/>} snap={visibleSnap} book={book} cutoff={cutoff} position={position} selected={selected} setSelected={setSelected} onClose={()=>setPanel(null)} onEvidence={openEvidence} initialScrollTop={contextScroll.current} onScrollPosition={saveContextScroll} onConnections={showConnections} connectionIds={visibleSnap?.storyGraph?.nodes.map(n=>n.id)}/>:<ContextPanel onHelp={viewingEvidence?undefined:()=>openHelp(null)} type={panel} snap={visibleSnap} cutoff={cutoff} position={position} selected={selected} setSelected={setSelected} onClose={()=>setPanel(null)} onJump={openEvidence}/>)}
   </div>
   {panel==='review'&&<KnowledgeReviewPanel bookId={id} cutoff={cutoff} snap={visibleSnap} state={reviewState} onClose={()=>setPanel(null)} onChanged={refreshGraph} onEvidence={openEvidence}/>}
   {panel==='settings'&&<SettingsPanel preferences={prefs} setPreference={setPreference} onClose={()=>setPanel(null)}/>}
  </div>
   <div className="reader-status" aria-live="polite">
    {busy ? <><LoaderCircle size={14} className="spin"/>{busy}<button onClick={()=>void cancel()}>Cancel</button></> : recoveryJob ? <span className={recoveryJob.recoveryRequired?'status-error':undefined}>{recoveryJob.error||'Analysis was interrupted. Retrying may charge the unfinished paragraph again.'}<button onClick={()=>void retryAnalysis()}>{recoveryJob.recoveryRequired?'Retry analysis (may charge again)':'Resume analysis'}</button>{recoveryJob.resumeAvailable&&<button onClick={()=>void cancel()}>Cancel</button>}</span> : err ? <span className="status-error">{err}<button onClick={()=>setErr('')} aria-label="Dismiss">×</button></span> : <span><Shield size={13}/> Reading aids through paragraph {aidThrough}</span>}
   </div>
  </main>
 );
}

function SettingsPanel({preferences,setPreference,onClose}:{preferences:ReaderPreferences;setPreference:<K extends keyof ReaderPreferences>(key:K,value:ReaderPreferences[K])=>void;onClose:()=>void}) {
 return (
  <aside className="context-panel settings-panel">
   <div className="panel-heading">
    <div><span className="eyebrow">APPEARANCE</span><h2>Reading settings</h2></div>
    <button className="icon-button" onClick={onClose} aria-label="Close settings"><X size={17}/></button>
   </div>
   <label className="setting-row">Typeface
    <select value={preferences.font} onChange={event=>setPreference('font',event.target.value as ReaderPreferences['font'])}>
     <option value="serif">Serif</option><option value="sans">Sans serif</option>
    </select>
   </label>
   <div className="setting-row"><span>Text size</span>
    <div className="size-buttons">
     <button onClick={()=>setPreference('size',Math.max(16,preferences.size-1))} aria-label="Smaller text"><Minus size={15}/></button>
     <span>{preferences.size}px</span>
     <button onClick={()=>setPreference('size',Math.min(30,preferences.size+1))} aria-label="Larger text"><Plus size={15}/></button>
    </div>
   </div>
   <div className="setting-row theme-setting"><span>Page color</span>
    <div className="theme-options">
     {(['system','paper','sepia','night'] as const).map(theme=><button key={theme} className={`theme-swatch swatch-${theme} ${preferences.theme===theme?'chosen':''}`} onClick={()=>setPreference('theme',theme)} aria-label={`${theme} background`} aria-pressed={preferences.theme===theme}/>)}
    </div>
   </div>
   <label className="setting-row"><span>Text beneath summaries</span><input type="checkbox" checked={preferences.layered} onChange={event=>setPreference('layered',event.target.checked)}/></label>
   <label className="setting-row"><span>Subtle transitions</span><input type="checkbox" checked={preferences.animate} onChange={event=>setPreference('animate',event.target.checked)}/></label>
   <div className="setting-row"><span>Keyboard</span><span>← → pages · − + zoom · 0 text</span></div>
   <div className="setting-row"><span>Pinch in the text</span><span>Close to zoom out · spread to zoom in</span></div>
  </aside>
 );
}

function ContextPanel({onHelp,snap,cutoff,position,selected,setSelected,onClose,onJump}:{onHelp?:()=>void;type:Panel;snap:ContextSnapshot|null;cutoff:number;position:number;selected:string;setSelected:(x:string)=>void;onClose:()=>void;onJump:(p:number)=>void}) {
  const [all,setAll]=useState(false);
  const entities=(snap?.entities||[]).filter(entity=>entity.introducedAt<=cutoff&&(all||entity.claims.some(claim=>claim.evidence.some(evidence=>Math.abs(evidence.position-position)<=18))));
  const active=selected?entities.find(entity=>entity.id===selected):entities[0];

  return (
    <aside className="context-panel">
      <div className="panel-heading">
        <div><span className="eyebrow">KNOWN SO FAR</span><h2>People &amp; places</h2></div>
        <button className="icon-button" onClick={onClose} aria-label="Close context"><X size={17}/></button>
      </div>
      {onHelp&&<button className="button button-subtle thread-trigger" onClick={onHelp}>I lost the thread</button>}
      <label className="all-toggle">
        <input type="checkbox" checked={all} onChange={event=>setAll(event.target.checked)}/>
        Show all introduced
      </label>
      {entities.length===0 ? (
        <p className="panel-empty">No people, places or objects are ready through paragraph {cutoff}.</p>
      ) : (
        <>
          <div className="entity-list">
            {entities.map(entity=>(
              <button key={entity.id} className={active?.id===entity.id?'selected':''} onClick={()=>setSelected(entity.id)}>
                <span>{entity.name}</span><small>{entity.kind}</small>
              </button>
            ))}
          </div>
          {active&&<div className="entity-detail">
            <span className="entity-kind">{active.kind}</span><h3>{active.name}</h3>
            {active.claims.filter(claim=>claim.availableThrough<=cutoff).map(claim=>(
              <div className="claim" key={claim.id}>
                <p>{claim.text}</p>
                {claim.evidence.filter(evidence=>evidence.position<=cutoff).map(evidence=>(
                  <blockquote key={evidence.position}>
                    <Quote size={13}/><span>“{evidence.quote}”</span>
                    <button onClick={()=>onJump(evidence.position)}>Paragraph {evidence.position}</button>
                  </blockquote>
                ))}
              </div>
            ))}
          </div>}
        </>
      )}
      <div className="context-foot">Available context ends at paragraph {cutoff}.</div>
    </aside>
  );
}
function StoryGraph({snap,cutoff,onJump}:{snap:ContextSnapshot|null;cutoff:number;onJump:(p:number)=>void}) {
  const relationships=(snap?.relationships||[]).filter(relationship=>relationship.availableThrough<=cutoff);
  return (
    <div className="graph-view">
      <div className="graph-view-head"><div><span className="eyebrow">THROUGH PARAGRAPH {cutoff}</span><h1>Story connections</h1></div></div>
      <p className="graph-intro">Each connection keeps the wording and attribution from its supporting claim.</p>
      {relationships.length===0 ? (
        <div className="graph-empty"><Network size={28}/><p>Connections will appear here as they become known.</p></div>
      ) : (
        <div className="connection-list">
          {relationships.map(relationship=>{
            const claim=snap?.claims.find(item=>item.id===relationship.claimId);
            const evidence=relationship.evidence.find(item=>item.position<=cutoff);
            if(!claim||!evidence)return null;
            return <article className="connection-card" key={relationship.id}>
              <p>{claim.text}</p>
              <button onClick={()=>onJump(evidence.position)}>Paragraph {evidence.position}</button>
            </article>;
          })}
        </div>
      )}
    </div>
  );
}
