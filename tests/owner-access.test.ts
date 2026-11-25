import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OWNER_COOKIE, createCliCredential, createPairingTicket, exchangePairingTicket, ownerAuthorized, ownerDirectory, readCliCredential, revokeOwnerCredentials, SESSION_SECONDS } from '../src/lib/server/owner-access';
import { assertPrivateFile, ensurePrivateDirectory, writePrivateFile } from '../src/lib/server/private-files';

function broadenPermissions(filename: string, directory: boolean) {
  if (process.platform !== 'win32') { chmodSync(filename, directory ? 0o755 : 0o644); return; }
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference='Stop'
$p=$env:MARGINALIA_PRIVATE_PATH
$sid=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-11')
if($env:MARGINALIA_PRIVATE_DIRECTORY -eq '1'){
  $acl=[System.IO.Directory]::GetAccessControl($p)
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
  [System.IO.Directory]::SetAccessControl($p,$acl)
}else{
  $acl=[System.IO.File]::GetAccessControl($p)
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'Read','Allow')
  $acl.AddAccessRule($rule)
  [System.IO.File]::SetAccessControl($p,$acl)
}
`], { env: { ...process.env, MARGINALIA_PRIVATE_PATH: filename, MARGINALIA_PRIVATE_DIRECTORY: directory ? '1' : '0' }, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
}

test('only a locally issued, unexpired, one-use ticket can issue an opaque session', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'owner-access-'));
  const previous = process.env.EBOOK_DATA_DIR;
  process.env.EBOOK_DATA_DIR = directory;
  try {
    assert.equal(ownerAuthorized(new Headers()), false);
    assert.equal(exchangePairingTicket('x'.repeat(43)), null, 'HTTP cannot bootstrap an owner');
    const now = Date.now(), code = createPairingTicket(now);
    assert.equal(ownerAuthorized(new Headers({ authorization: `Bearer ${code}` }), now), false, 'pairing ticket is not an API credential');
    assert.equal(exchangePairingTicket('wrong'), null);
    const session = exchangePairingTicket(code, now)!;
    assert.match(session, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(session, code);
    assert.equal(exchangePairingTicket(code, now), null, 'consumed once');
    const headers = new Headers({ cookie: `${OWNER_COOKIE}=${session}` });
    assert.equal(ownerAuthorized(headers, now), true);
    assert.equal(ownerAuthorized(headers, now + SESSION_SECONDS * 1000), false);
    const expired = createPairingTicket(now);
    assert.equal(exchangePairingTicket(expired, now + 5 * 60 * 1000), null);
    const replaced = createPairingTicket(now);
    createPairingTicket(now);
    assert.equal(exchangePairingTicket(replaced, now), null, 'new launch replaces outstanding ticket');
    const filename = createCliCredential(), token = readCliCredential();
    assert.equal(readFileSync(filename, 'utf8').trim(), token);
    const linked = path.join(ownerDirectory(), 'linked-token');
    linkSync(filename, linked);
    try { assert.throws(() => readCliCredential(), /regular, unlinked/); }
    finally { unlinkSync(linked); }
    assert.equal(ownerAuthorized(new Headers({ authorization: `Bearer ${token}` }), now), true);
    assert.equal(ownerAuthorized(new Headers({ cookie: `${OWNER_COOKIE}=${token}` }), now), false, 'CLI and browser credentials are distinct');
    createCliCredential();
    assert.equal(ownerAuthorized(new Headers({ authorization: `Bearer ${token}` }), now), false, 'rotation rejects old CLI token');
    revokeOwnerCredentials();
    assert.equal(ownerAuthorized(headers, now), false);
    assert.throws(() => readCliCredential());
  } finally {
    if (previous === undefined) delete process.env.EBOOK_DATA_DIR; else process.env.EBOOK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an existing broadly accessible access directory fails closed', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'owner-permissions-')), previous = process.env.EBOOK_DATA_DIR;
  process.env.EBOOK_DATA_DIR = directory;
  try {
    mkdirSync(ownerDirectory(), { mode: 0o755 });
    assert.throws(() => createPairingTicket(), /Private directory|owner-only Windows/);
  } finally {
    if (previous === undefined) delete process.env.EBOOK_DATA_DIR; else process.env.EBOOK_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('replacing a previously verified directory cannot reuse its cached permission check', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'owner-replacement-')), directory = path.join(parent, 'private');
  try {
    ensurePrivateDirectory(directory);
    renameSync(directory, directory + '-old');
    mkdirSync(directory, { mode: 0o755 });
    assert.throws(() => ensurePrivateDirectory(directory), /Private directory|owner-only Windows/);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test('broadening permissions on the same verified directory invalidates access immediately', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'owner-dir-acl-')), directory = path.join(parent, 'private');
  try {
    ensurePrivateDirectory(directory); ensurePrivateDirectory(directory);
    const before = lstatSync(directory, { bigint: true });
    broadenPermissions(directory, true);
    const after = lstatSync(directory, { bigint: true });
    assert.equal(after.ino, before.ino); assert.equal(after.birthtimeNs, before.birthtimeNs);
    if (process.platform === 'win32') {
      assert.equal(after.mode, before.mode, 'Windows ACL changed without changing POSIX-style mode');
      assert.notEqual(after.ctimeNs, before.ctimeNs, 'NTFS security descriptor change updates ChangeTime');
    }
    assert.throws(() => ensurePrivateDirectory(directory), /Private directory|owner-only Windows/);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test('broadening permissions on the same verified private file invalidates access immediately', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'owner-file-acl-')), directory = path.join(parent, 'private'), filename = path.join(directory, 'synthetic-secret');
  try {
    ensurePrivateDirectory(directory); writePrivateFile(filename, 'synthetic test value'); assertPrivateFile(filename);
    const before = lstatSync(filename, { bigint: true });
    broadenPermissions(filename, false);
    const after = lstatSync(filename, { bigint: true });
    assert.equal(after.ino, before.ino); assert.equal(after.birthtimeNs, before.birthtimeNs);
    if (process.platform === 'win32') {
      assert.equal(after.mode, before.mode);
      assert.notEqual(after.ctimeNs, before.ctimeNs, 'NTFS file ACL change updates ChangeTime');
    }
    assert.throws(() => assertPrivateFile(filename), /Private file|owner-only Windows/);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});
