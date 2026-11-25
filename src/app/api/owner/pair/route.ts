import { NextResponse } from 'next/server';
import { localRequestOrigin } from '@/lib/server/local-access';
import { exchangePairingTicket, OWNER_COOKIE, SESSION_SECONDS } from '@/lib/server/owner-access';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  const origin = localRequestOrigin(request);
  if (!origin || request.headers.get('origin') !== origin) return NextResponse.json({ error: 'Open the pairing link directly on this computer.' }, { status: 403 });
  if (!request.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({ error: 'Expected a pairing code.' }, { status: 400 });
  // A pairing request is tiny. Bound streamed bodies even when Content-Length is absent.
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: 'Expected a pairing code.' }, { status: 400 });
  let raw = '', length = 0;
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 512) { await reader.cancel(); return NextResponse.json({ error: 'Pairing request too large.' }, { status: 413 }); }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  let token: unknown;
  try { token = JSON.parse(raw).code; } catch { /* invalid code */ }
  const session = typeof token === 'string' ? exchangePairingTicket(token) : null;
  if (!session) return NextResponse.json({ error: 'This pairing link expired or was already used. Run npm run owner -- pair for a new link.' }, { status: 401 });
  const response = NextResponse.json({ paired: true });
  response.headers.set('Cache-Control', 'private, no-store');
  response.cookies.set(OWNER_COOKIE, session, { httpOnly: true, sameSite: 'strict', secure: new URL(request.url).protocol === 'https:', path: '/', maxAge: SESSION_SECONDS });
  return response;
}
