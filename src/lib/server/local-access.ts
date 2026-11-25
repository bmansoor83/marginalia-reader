/** Keep the first single-owner build on loopback, including protection from DNS rebinding. */
export function localAccessError(request: { url: string; headers: Headers }): string | null {
  const host = request.headers.get('host')?.toLowerCase();
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) {
    return 'This reader is available only on this computer.';
  }
  let expectedOrigin: string;
  try {
    const protocol = new URL(request.url).protocol;
    if (protocol !== 'http:' && protocol !== 'https:') return 'Invalid request protocol.';
    // NextURL normalizes loopback IPs to localhost. Host retains the browser's actual origin.
    expectedOrigin = new URL(`${protocol}//${host}`).origin;
  } catch { return 'Invalid request URL.'; }
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.origin !== expectedOrigin) {
        return 'Open the reader directly to make this request.';
      }
    } catch {
      return 'Invalid request origin.';
    }
  }
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return 'Cross-site requests are not allowed.';
  return null;
}

/** Use only a validated local Host; NextRequest.url may rewrite loopback IPs to localhost. */
export function localRequestOrigin(request: { url: string; headers: Headers }): string | null {
  if (localAccessError(request)) return null;
  return new URL(`${new URL(request.url).protocol}//${request.headers.get('host')}`).origin;
}
