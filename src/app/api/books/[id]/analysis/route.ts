import { analysisJob, cancelAnalysis, createAnalysisJob } from '@/lib/server/analysis';
import { getBook } from '@/lib/server/storage';

export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };
async function idOf(params: Params['params']) { return (await params).id; }
export async function POST(request: Request, { params }: Params) {
  const id = await idOf(params);
  const book = getBook(id);
  if (!book) return Response.json({ error: 'Book not found' }, { status: 404 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: 'Request body must be JSON' }, { status: 400 }); }
  const target = (body as { target?: unknown })?.target;
  const retry = (body as { retry?: unknown })?.retry;
  if (retry !== undefined && typeof retry !== 'boolean') return Response.json({ error: 'retry must be a boolean' }, { status: 400 });
  if (!Number.isInteger(target) || Number(target) < 1 || Number(target) > book.paragraphCount) return Response.json({ error: `target must be an integer from 1 to ${book.paragraphCount}` }, { status: 400 });
  const job = createAnalysisJob(id, Number(target), undefined, { retry: retry === true });
  if (!job) return Response.json({ error: 'Book not found' }, { status: 404 });
  return Response.json({ job }, { status: ['queued', 'running'].includes(job.status) ? 202 : 200, headers: { 'cache-control': 'private, no-store' } });
}
export async function GET(_request: Request, { params }: Params) {
  const id = await idOf(params);
  if (!getBook(id)) return Response.json({ error: 'Book not found' }, { status: 404 });
  return Response.json({ job: analysisJob(id) }, { headers: { 'cache-control': 'private, no-store' } });
}
export async function DELETE(_request: Request, { params }: Params) {
  const id = await idOf(params);
  if (!getBook(id)) return Response.json({ error: 'Book not found' }, { status: 404 });
  return Response.json({ job: cancelAnalysis(id) }, { headers: { 'cache-control': 'private, no-store' } });
}
