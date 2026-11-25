import {readThrough,knownThrough} from '@/lib/reader/knowledge-window';
import {readingPointRecaps} from '@/lib/reader/recap-prefix';
import type { SummaryLevel } from '@/lib/contracts';
import { createAnalysisJob } from '@/lib/server/analysis';
import { ProviderUnavailableError } from '@/lib/server/provider';
import { boundedSummaries, projectReviewedSummary } from '@/lib/server/knowledge';
import { getAnalysis, getBook } from '@/lib/server/storage';
import { prepareSummary, SummaryBudgetError, SummaryRangeError, SummaryStaleError, SummaryUnsupportedError } from '@/lib/server/summary';

export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };
const LEVELS = ['paragraph', 'scene', 'chapter', 'book'] as const;
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const book = getBook(id);
  if (!book) return Response.json({ error: 'Book not found' }, { status: 404 });
  let body: { level?: unknown; start?: unknown; end?: unknown; cutoff?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: 'Request body must be JSON' }, { status: 400 }); }
  const { level, start, end, cutoff } = body;
  if (!LEVELS.includes(level as SummaryLevel) || !Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(cutoff) || Number(start) < 1 || Number(end) < Number(start) || Number(end) > book.paragraphCount || Number(cutoff) < Number(end) || Number(cutoff) > book.paragraphCount) return Response.json({ error: 'Provide a supported level and valid inclusive start, end, and cutoff positions' }, { status: 400 });
  const analysis = getAnalysis(id);
  if(analysis.readingPointRecaps){
    const through=readThrough(book,Number(cutoff));
    if(Number(end)>through)return Response.json({error:'The requested summary exceeds your saved reading boundary.'},{status:409});
    const visible=analysis.summaries.filter(s=>s.revision===book.revision&&s.end<=through&&knownThrough(s,through));
    const at=Number(end);
    const summary=boundedSummaries(visible,level as SummaryLevel,Number(start),at,through,book.revision)
      ?? boundedSummaries(readingPointRecaps(book,visible.filter(s=>knownThrough(s,at)&&s.end<=at),at),level as SummaryLevel,Number(start),at,through,book.revision);
    if(summary)return Response.json({summary:projectReviewedSummary(id,summary,through)},{headers:{'cache-control':'private, no-store'}});
  }
  // A published reading trial is an immutable comparison: browsing cannot generate
  // or mix in summaries from the regular on-demand pipeline.
  if (book.preparedOnly) {
    const summary = boundedSummaries(analysis.summaries, level as SummaryLevel, Number(start), Number(end), Number(cutoff), book.revision);
    return Response.json({ summary: projectReviewedSummary(id, summary, Number(cutoff)) }, { headers: { 'cache-control': 'private, no-store' } });
  }
  if (analysis.analysisThrough < Number(end)) {
    const job = createAnalysisJob(id, Number(end));
    return Response.json({ summary: null, ...(job ? { job } : {}) }, { status: 202, headers: { 'cache-control': 'private, no-store' } });
  }
  try {
    const result = await prepareSummary({ bookId: id, level: level as SummaryLevel, start: Number(start), end: Number(end), cutoff: Number(cutoff), signal: request.signal });
    return Response.json({ summary: projectReviewedSummary(id, result.summary, Number(cutoff)), progress: result.progress }, { headers: { 'cache-control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof SummaryBudgetError) return Response.json({ summary: null, error: error.message, progress: error.progress }, { status: 202, headers: { 'cache-control': 'private, no-store' } });
    if (error instanceof SummaryUnsupportedError) return Response.json({ summary: null, error: error.message }, { status: 200, headers: { 'cache-control': 'private, no-store' } });
    if (error instanceof SummaryStaleError) return Response.json({ summary: null, error: error.message }, { status: 409 });
    if (error instanceof SummaryRangeError) return Response.json({ summary: null, error: error.message }, { status: error.message === 'Book not found.' ? 404 : 400 });
    return Response.json({ summary: null, error: error instanceof ProviderUnavailableError ? error.message : error instanceof Error ? error.message.slice(0, 300) : 'Summary generation failed' }, { status: error instanceof ProviderUnavailableError ? 503 : 502 });
  }
}
