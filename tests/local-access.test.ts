import test from 'node:test';
import assert from 'node:assert/strict';
import { localAccessError, localRequestOrigin } from '../src/lib/server/local-access';

function request(host: string, extras: Record<string, string> = {}) {
  return { url: `http://${host}/api/books`, headers: new Headers({ host, ...extras }) };
}
test('local origin validation is an additional gate, separate from owner authorization', () => {
  assert.equal(localAccessError(request('127.0.0.1:4380', { origin: 'http://127.0.0.1:4380' })), null);
  assert.equal(localAccessError(request('localhost:4380')), null);
  assert.equal(localAccessError(request('[::1]:4380')), null);
});
test('untrusted pages cannot drive uploads or analysis on the local server', () => {
  assert.ok(localAccessError(request('127.0.0.1:4380', { origin: 'https://untrusted.example' })));
  assert.ok(localAccessError(request('127.0.0.1:4380', { origin: 'null' })));
  assert.ok(localAccessError(request('127.0.0.1:4380', { 'sec-fetch-site': 'cross-site' })));
  assert.ok(localAccessError(request('127.0.0.1:4380', { 'sec-fetch-site': 'same-site' })), 'other loopback ports are separate origins');
});
test('host validation rejects rebinding names and accidental network exposure', () => {
  for (const host of ['localhost.evil.example:4380', '192.168.1.10:4380', 'evil.example', '127.0.0.1.evil.example']) {
    assert.ok(localAccessError(request(host)), host);
  }
});

test('Next loopback URL normalization preserves the browser Host for pairing and redirects', () => {
  for (const host of ['127.0.0.1:4380', '[::1]:4380', 'localhost:4380']) {
    const normalized = { url: 'http://localhost:4380/api/owner/pair', headers: new Headers({ host, origin: `http://${host}` }) };
    assert.equal(localAccessError(normalized), null);
    assert.equal(localRequestOrigin(normalized), `http://${host}`);
    assert.equal(new URL('/pair', localRequestOrigin(normalized)!).origin, `http://${host}`);
  }
  assert.equal(localRequestOrigin({ url: 'http://localhost:4380/', headers: new Headers({ host: 'untrusted.example' }) }), null);
  assert.equal(localRequestOrigin({ url: 'file:///tmp/private', headers: new Headers({ host: 'localhost' }) }), null);
});
