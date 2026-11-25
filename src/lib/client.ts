import type { ReadingHelpAnswer, ReadingHelpRequest, AnalysisJob, BookDetail, BookSummary, ChapterFinding, ContextSnapshot, ProviderStatus, ReaderPreferences, ReaderProgress, Summary, SummaryLevel } from '@/lib/contracts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}
export const api = {
  books: () => request<{books: BookSummary[]}>('/api/books'),
  sample: () => request<{book: BookDetail}>('/api/books/sample', {method:'POST'}),
  upload: (file: File) => { const body = new FormData(); body.set('file', file); return request<{book: BookDetail}>('/api/books', {method:'POST', body}); },
  book: (id: string) => request<{book: BookDetail}>(`/api/books/${encodeURIComponent(id)}`),
  remove: (id: string) => request<{ok:true}>(`/api/books/${encodeURIComponent(id)}`, {method:'DELETE'}),
  update: (id:string, progress?:Partial<ReaderProgress>, preferences?:Partial<ReaderPreferences>) => request<{progress:ReaderProgress;preferences:ReaderPreferences}>(`/api/books/${encodeURIComponent(id)}/progress`, {method:'PATCH',keepalive:true,headers:{'content-type':'application/json'},body:JSON.stringify({progress,preferences,advanceOnly:true})}),
  context: (id:string, cutoff:number, signal?:AbortSignal) => request<ContextSnapshot>(`/api/books/${encodeURIComponent(id)}/context?cutoff=${cutoff}`,{signal}),
  readingHelp: (id:string, body:ReadingHelpRequest, signal:AbortSignal) => request<ReadingHelpAnswer>(`/api/books/${encodeURIComponent(id)}/reading-help`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal}),
  review: (id:string, chapterId:string, findingId:string, cutoff:number, revision:number, decision:ChapterFinding['decision']) => request<ContextSnapshot>(`/api/books/${encodeURIComponent(id)}/reviews`,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({chapterId,findingId,cutoff,revision,decision})}),
  settings: () => request<ProviderStatus>('/api/settings'),
  analyze: (id:string,target:number,retry=false) => request<{job:AnalysisJob}>(`/api/books/${encodeURIComponent(id)}/analysis`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({target,retry})}),
  job: (id:string) => request<{job:AnalysisJob|null}>(`/api/books/${encodeURIComponent(id)}/analysis`),
  cancel: (id:string) => request<{job:AnalysisJob}>(`/api/books/${encodeURIComponent(id)}/analysis`,{method:'DELETE'}),
  summary: (id:string,level:SummaryLevel,start:number,end:number,cutoff:number,signal?:AbortSignal) => request<{summary:Summary|null;job?:AnalysisJob;error?:string}>(`/api/books/${encodeURIComponent(id)}/summaries`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({level,start,end,cutoff}),signal}),
};
