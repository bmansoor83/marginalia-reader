import { getReaderContext } from '@/lib/server/knowledge';

export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const raw = new URL(request.url).searchParams.get('cutoff');
  if (raw === null || !/^\d+$/.test(raw)) return Response.json({ error: 'cutoff must be a non-negative integer' }, { status: 400 });
  const context = getReaderContext(id, Number(raw));
  return context ? Response.json(context, { headers: { 'cache-control': 'private, no-store' } }) : Response.json({ error: 'Book not found' }, { status: 404 });
}
