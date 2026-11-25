import { z } from 'zod';
import { getReaderContext } from '@/lib/server/knowledge';
import { decideChapterFinding,getBook } from '@/lib/server/storage';

export const runtime = 'nodejs';
const bodySchema = z.object({
  chapterId: z.string().min(1), findingId: z.string().min(1), cutoff: z.number().int().nonnegative(),
  revision: z.number().int().nonnegative(), decision: z.enum(['pending', 'accepted', 'dismissed']),
}).strict();
const headers = { 'cache-control': 'private, no-store' };
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let raw: unknown;
  try { raw = await request.json(); } catch { return Response.json({ error: 'Invalid review update.' }, { status: 400, headers }); }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ error: 'Invalid review update.' }, { status: 400, headers });
  const { revision, cutoff, chapterId, findingId, decision } = parsed.data;
  // One generic response covers missing, unread, and stale review material.
  if (cutoff>(getBook(id)?.progress.cutoff??-1)||!decideChapterFinding(id, revision, cutoff, chapterId, findingId, decision)) return Response.json({ error: 'Review update unavailable.' }, { status: 409, headers });
  return Response.json(getReaderContext(id, cutoff), { headers });
}
