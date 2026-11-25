import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createOwnerAccess, readerURL, trustedReaderOrigin } from '../scripts/owner-access.mjs';
import { exchangePairingTicket, OWNER_COOKIE } from '../src/lib/server/owner-access';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
const close = (server: Server) => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); });

test('QA target validation excludes remote, ambiguous and credential-bearing origins', () => {
  for (const origin of ['https://127.0.0.1', 'http://127.0.0.1.evil.example', 'http://192.168.1.2', 'http://localhost/private', 'http://user@localhost', 'http://localhost?other=1', 'http://localhost#secret']) {
    assert.throws(() => trustedReaderOrigin(origin));
  }
  assert.equal(trustedReaderOrigin('http://127.0.0.1:4380'), 'http://127.0.0.1:4380');
  assert.equal(readerURL('http://127.0.0.1:4380', '/api/books').pathname, '/api/books');
  assert.throws(() => readerURL('http://127.0.0.1:4380', 'http://127.0.0.1:4381/api/books'));
  assert.throws(() => readerURL('http://127.0.0.1:4380', '//untrusted.example/api/books'));
});

test('QA credentials stay with the selected origin and browser pairing uses only a fragment', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'owner-client-'));
  let leaked = 0, pairing = 0, receivedCookie = '';
  const external = createServer((_req, res) => { leaked++; res.end('unexpected'); });
  const externalOrigin = await listen(external);
  let cookie = '';
  let origin = '';
  const reader = createServer(async (req, res) => {
    if (req.url === '/pair') { assert.equal(req.headers.cookie, undefined); res.end('ready'); return; }
    if (req.url === '/api/owner/pair') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const code = JSON.parse(raw).code;
      assert.match(code, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(req.headers.origin, origin); assert.equal(req.headers.authorization, undefined);
      const previous = process.env.EBOOK_DATA_DIR;
      try {
        process.env.EBOOK_DATA_DIR = directory;
        const session = exchangePairingTicket(code);
        assert.ok(session, 'ticket was created in the explicitly selected library');
        cookie = OWNER_COOKIE + '=' + session;
      } finally { if (previous === undefined) delete process.env.EBOOK_DATA_DIR; else process.env.EBOOK_DATA_DIR = previous; }
      pairing++; res.setHeader('Set-Cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/'); res.end('{}'); return;
    }
    receivedCookie = req.headers.cookie || '';
    assert.equal(req.headers.authorization, undefined, 'QA never attaches a bearer globally');
    if (req.url === '/redirect') { res.writeHead(302, { Location: externalOrigin + '/stolen' }); res.end(); return; }
    res.end('private');
  });
  try {
    origin = await listen(reader);
    const access = await createOwnerAccess(origin, { dataDirectory: directory });
    assert.equal(pairing, 1);
    assert.equal(await (await access.fetch('/api/books')).text(), 'private');
    assert.equal(receivedCookie, cookie);
    await assert.rejects(access.fetch(externalOrigin + '/stolen'), /outside the selected reader/);
    await assert.rejects(access.fetch('/redirect', { redirect: 'follow' }), /fetch failed/);
    assert.equal(leaked, 0, 'redirects never forward the session to another origin');
    let pairedURL = '', finishedURL = '', closed = false;
    const context = { async newPage() { return {
      async goto(url: string) { pairedURL = url; },
      async waitForURL(url: string) { finishedURL = url; },
      async close() { closed = true; },
    }; } };
    await access.pairBrowser(context as unknown as Parameters<typeof access.pairBrowser>[0]);
    const link = new URL(pairedURL);
    assert.equal(link.origin, origin); assert.equal(link.pathname, '/pair'); assert.equal(link.search, '');
    assert.match(link.hash, /^#[A-Za-z0-9_-]{43}$/);
    assert.equal(finishedURL, origin + '/'); assert.ok(closed);
  } finally { await close(reader); await close(external); rmSync(directory, { recursive: true, force: true }); }
});
