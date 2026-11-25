import { NextResponse } from 'next/server';
import { getOfflineEpub } from '@/lib/server/offline-epub-cache';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let bytes: Uint8Array | null;
  try { bytes = await getOfflineEpub(id); }
  catch { return NextResponse.json({ error: 'This book could not be prepared for offline reading.' }, { status: 422 }); }
  if (!bytes) return NextResponse.json({ error: 'Book not found.' }, { status: 404 });
  return new Response(bytes as BodyInit, { headers: { 'content-type': 'application/epub+zip', 'cache-control': 'private, no-store', 'content-disposition': 'inline; filename="book.epub"', 'x-content-type-options': 'nosniff' } });
}
