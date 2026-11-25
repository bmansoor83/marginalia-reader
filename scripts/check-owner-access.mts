/** Benign tests against real Next route handling. Requires npm run build. No provider calls. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { createPairingTicket, createCliCredential, readCliCredential, revokeOwnerCredentials } from '../src/lib/server/owner-access';

const directory = mkdtempSync(path.join(tmpdir(), 'owner-http-'));
const previous = process.env.EBOOK_DATA_DIR;
process.env.EBOOK_DATA_DIR = directory;
const port = process.env.OWNER_TEST_PORT || '4397', base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', port], {
  env: { ...process.env, OPENAI_API_KEY: '', NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let logs = '';
server.stdout?.on('data', v => { logs += v; }); server.stderr?.on('data', v => { logs += v; });
const request = (url: string, options: RequestInit = {}) => fetch(base + url, { ...options, redirect: 'manual' });
const pair = (code: string, origin = base) => request('/api/owner/pair', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
try {
  let ready = false;
  for (let n = 0; n < 150; n++) {
    if (await request('/pair').then(r => r.ok).catch(() => false)) { ready = true; break; }
    if (server.exitCode !== null) throw new Error(logs);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, logs);
  for (const url of ['/api/books', '/api/books/sample', '/api/settings', '/api/future-private-route']) {
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal((await request(url, { method })).status, 401, `${method} ${url}`);
  }
  assert.equal((await pair('x'.repeat(43))).status, 401, 'HTTP cannot create an owner');
  for (const url of ['/', '/books/private', '/books/private?_rsc=test', '/books/private/illustration-preview']) {
    const response = await request(url, { headers: { RSC: '1' } });
    assert.equal(response.status, 303, url);
    const location = response.headers.get('location');
    assert.ok(location, `Missing redirect location for ${url}`);
    assert.equal(new URL(location, response.url).href, `${base}/pair`);
  }
  const code = createPairingTicket();
  assert.equal((await pair(code, 'https://untrusted.example')).status, 403, 'origin gate also protects pairing');
  assert.equal((await request('/api/owner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).status, 403, 'pair requires direct browser origin');
  const paired = await pair(code);
  assert.equal(paired.status, 200);
  const cookieHeader = paired.headers.get('set-cookie')!;
  assert.match(cookieHeader, /HttpOnly/i); assert.match(cookieHeader, /SameSite=Strict/i); assert.match(cookieHeader, /Path=\//i);
  assert.equal(JSON.stringify(await paired.json()).includes(code), false);
  const cookie = cookieHeader.split(';')[0], browser = { cookie, origin: base, 'sec-fetch-site': 'same-origin' };
  assert.equal((await pair(code)).status, 401, 'cannot exchange twice');
  assert.equal((await pair(createPairingTicket(Date.now() - 300001))).status, 401, 'expired local ticket rejected over HTTP');
  const racing = createPairingTicket();
  assert.deepEqual((await Promise.all([pair(racing), pair(racing)])).map(r => r.status).sort(), [200, 401], 'simultaneous exchanges issue one session');
  assert.equal((await request('/api/books', { headers: browser })).status, 200);
  assert.equal((await request('/', { headers: browser })).status, 200);
  assert.equal((await request('/api/books', { headers: { ...browser, origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await request('/api/books', { headers: { cookie, 'sec-fetch-site': 'same-site' } })).status, 403);
  // Fetch derives Host from the URL. Send the test header on the wire to exercise the host gate.
  const [foreignHostResponse] = await once(get(base + '/api/books', { headers: { host: 'untrusted.example' } }), 'response');
  foreignHostResponse.resume();
  assert.equal(foreignHostResponse.statusCode, 403, 'foreign Host rejected');
  assert.equal((await request('/api/books?token=' + code)).status, 401);
  assert.equal((await request('/api/books', { headers: { authorization: 'Bearer ' + 'x'.repeat(43) } })).status, 401);
  createCliCredential();
  const cli = { authorization: `Bearer ${readCliCredential()}` };
  assert.equal((await request('/api/books', { headers: cli })).status, 200);
  const installed = await request('/api/books/sample', { method: 'POST', headers: cli });
  assert.equal(installed.status, 201);
  const { book } = await installed.json(), api = `/api/books/${book.id}`;
  const endpoints = ['', '/content', '/analysis', '/chapter-graph', '/context', '/illustrations', '/illustrations/references', '/illustrations/fake/asset', '/illustrations/fake/feedback', '/knowledge', '/progress', '/reading-help', '/reviews', '/summaries', '/visual-profiles', '/visual-profiles/correction'];
  for (const suffix of endpoints) {
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal((await request(api + suffix, { method })).status, 401, `${method} ${suffix}`);
  }
  assert.equal((await request('/api/settings')).status, 401);
  assert.equal((await request(api, { headers: browser })).status, 200);
  assert.equal((await request(api + '/content', { headers: browser })).status, 200);
  assert.equal((await request(`/books/${book.id}/illustration-preview`, { headers: browser })).status, 404, 'unused full-book SSR preview removed');
  assert.equal((await request(api + '/progress', { method: 'PATCH', headers: { ...browser, 'content-type': 'application/json' }, body: JSON.stringify({ progress: { position: 1 } }) })).status, 200);
  revokeOwnerCredentials();
  assert.equal((await request(api, { headers: browser })).status, 401);
  assert.equal((await request(api, { headers: cli })).status, 401);
  console.log(JSON.stringify({ privateSSR: true, oneTimePairing: true, httpOnlySession: true, authorizedBrowserAndCLI: true, allSensitiveMethodsRejected: true, originAndRebindingRejected: true, revocation: true }));
} finally {
  if (server.exitCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; }
  if (previous === undefined) delete process.env.EBOOK_DATA_DIR; else process.env.EBOOK_DATA_DIR = previous;
  rmSync(directory, { recursive: true, force: true });
}
