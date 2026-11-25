import { NextResponse, type NextRequest } from 'next/server';
import { localAccessError, localRequestOrigin } from './lib/server/local-access';
import { ownerAuthorized } from './lib/server/owner-access';

function privateResponse(response: NextResponse) {
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export function proxy(request: NextRequest) {
  const error = localAccessError(request);
  if (error) return privateResponse(NextResponse.json({ error }, { status: 403 }));
  const pathname = request.nextUrl.pathname;
  if (pathname === '/pair' || pathname === '/api/owner/pair') return privateResponse(NextResponse.next());
  let authorized = false;
  try { authorized = ownerAuthorized(request.headers); }
  catch { return privateResponse(NextResponse.json({ error: 'Owner access is unavailable. Check private directory permissions locally.' }, { status: 503 })); }
  if (!authorized) {
    if (pathname.startsWith('/api/')) return privateResponse(NextResponse.json({ error: 'Pair this browser with your private reader.' }, { status: 401 }));
    return privateResponse(NextResponse.redirect(new URL('/pair', localRequestOrigin(request)!), 303));
  }
  return privateResponse(NextResponse.next());
}
// Only the public application bundle is exempt. SSR, RSC, images and future routes stay private.
export const config = { matcher: '/((?!_next/static/|_next/webpack-hmr).*)' };
