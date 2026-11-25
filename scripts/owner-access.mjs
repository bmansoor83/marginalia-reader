import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export function trustedReaderOrigin(input) {
  const url = new URL(input);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('QA requires an exact local HTTP reader origin.');
  }
  return url.origin;
}

export function readerURL(origin, input) {
  const trusted = trustedReaderOrigin(origin);
  const url = new URL(input instanceof Request ? input.url : input, trusted);
  if (url.origin !== trusted || url.username || url.password) throw new Error('Refusing to send owner credentials outside the selected reader origin.');
  return url;
}

/** Each subprocess uses the explicitly selected library, or the same .env.local as the reader. */
function ticket(dataDirectory) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./issue-owner-ticket.mts', import.meta.url))], {
    env: { ...process.env, ...(dataDirectory ? { EBOOK_DATA_DIR: path.resolve(dataDirectory) } : {}) }, encoding: 'utf8', windowsHide: true,
  });
  if (result.status !== 0) throw new Error('Unable to create a local QA pairing ticket. Check the selected library and its owner-only access permissions.');
  let code;
  try { code = JSON.parse(result.stdout).code; } catch { /* fail closed without printing secret-bearing output */ }
  if (!/^[A-Za-z0-9_-]{43}$/.test(code || '')) throw new Error('Invalid local pairing ticket response.');
  return code;
}

export async function createOwnerAccess(input, { dataDirectory, readyTimeoutMs = 15000 } = {}) {
  const origin = trustedReaderOrigin(input);
  const until = Date.now() + readyTimeoutMs;
  while (true) {
    if (await fetch(origin + '/pair', { redirect: 'error' }).then(r => r.ok).catch(() => false)) break;
    if (Date.now() >= until) throw new Error('The selected local reader did not become ready. Start it before running QA.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const response = await fetch(origin + '/api/owner/pair', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ code: ticket(dataDirectory) }), redirect: 'error',
  });
  if (!response.ok) throw new Error('QA could not pair with the selected library. Set EBOOK_DATA_DIR to the directory used by this reader.');
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  if (!cookie || !/^marginalia_owner=[A-Za-z0-9_-]{43}$/.test(cookie)) throw new Error('Reader did not issue an owner session.');
  return {
    async fetch(input, init = {}) {
      const url = readerURL(origin, input);
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      headers.set('cookie', cookie);
      // Never follow even a same-origin redirect; a later redirect could escape the bound origin.
      return fetch(input instanceof Request ? new Request(url, input) : url, { ...init, headers, redirect: 'error' });
    },
    async pairBrowser(context) {
      // Exercise the real first-run UI. No bearer or extra headers are attached to the context.
      const page = await context.newPage();
      try {
        await page.goto(origin + '/pair#' + ticket(dataDirectory));
        await page.waitForURL(origin + '/', { timeout: 15000 });
      } catch {
        throw new Error('QA browser pairing failed. Confirm that the reader uses the selected library and its pairing page loads.');
      } finally { await page.close(); }
    },
  };
}
