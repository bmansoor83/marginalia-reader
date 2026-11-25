import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertPrivateFile, ensurePrivateDirectory, writePrivateFile } from './private-files';

export const OWNER_COOKIE = 'marginalia_owner';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const PAIR_MS = 5 * 60 * 1000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const valid = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
export function ownerDirectory(): string {
  return path.join(path.resolve(process.env.EBOOK_DATA_DIR || '.data'), '.owner-access');
}

function openStore(create = false): DatabaseSync | null {
  const directory = ownerDirectory(), filename = path.join(directory, 'access.sqlite');
  if (!create && !existsSync(filename)) return null;
  if (create) mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
  ensurePrivateDirectory(directory);
  if (!existsSync(filename)) writePrivateFile(filename, new Uint8Array());
  assertPrivateFile(filename);
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout=5000;');
  if (create) db.exec(`CREATE TABLE IF NOT EXISTS credentials (kind TEXT NOT NULL, digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS credential_kind ON credentials(kind);`);
  return db;
}

/** Local process only: never expose ticket creation or CLI token reads over HTTP. */
export function createPairingTicket(now = Date.now()): string {
  const db = openStore(true)!, token = secret();
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare("DELETE FROM credentials WHERE kind='pair' OR expires<=?").run(now);
    db.prepare('INSERT INTO credentials VALUES(?,?,?)').run('pair', hash(token), now + PAIR_MS);
    db.exec('COMMIT');
    return token;
  } finally { db.close(); }
}

/** Consume and issue in one transaction, including between Next workers. */
export function exchangePairingTicket(token: string, now = Date.now()): string | null {
  if (!valid(token)) return null;
  const db = openStore();
  if (!db) return null;
  try {
    db.exec('BEGIN IMMEDIATE');
    const removed = db.prepare("DELETE FROM credentials WHERE kind='pair' AND digest=? AND expires>?").run(hash(token), now);
    if (removed.changes !== 1) { db.exec('ROLLBACK'); return null; }
    const session = secret();
    db.prepare('INSERT INTO credentials VALUES(?,?,?)').run('session', hash(session), now + SESSION_SECONDS * 1000);
    db.exec('COMMIT');
    return session;
  } finally { db.close(); }
}

export function readCliCredential(): string {
  const filename = path.join(ownerDirectory(), 'cli-token');
  assertPrivateFile(filename);
  const token = readFileSync(filename, 'utf8').trim();
  if (!valid(token)) throw new Error('Invalid CLI credential. Run npm run owner -- token.');
  return token;
}

export function createCliCredential(): string {
  const db = openStore(true)!, filename = path.join(ownerDirectory(), 'cli-token');
  try {
    const token = secret();
    // Rotating invalidates the previous token. Only the private file receives its plaintext.
    if (existsSync(filename)) { assertPrivateFile(filename); unlinkSync(filename); }
    writePrivateFile(filename, token + '\n');
    db.exec('BEGIN IMMEDIATE');
    db.prepare("DELETE FROM credentials WHERE kind='cli'").run();
    db.prepare('INSERT INTO credentials VALUES(?,?,?)').run('cli', hash(token), 8640000000000000);
    db.exec('COMMIT');
    return filename;
  } finally { db.close(); }
}

export function ownerAuthorized(headers: Headers, now = Date.now()): boolean {
  const bearer = headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  const cookie = headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(OWNER_COOKIE + '='))?.slice(OWNER_COOKIE.length + 1);
  const token = bearer || cookie;
  if (!token || !valid(token)) return false;
  const db = openStore();
  if (!db) return false;
  try { return !!db.prepare('SELECT 1 FROM credentials WHERE kind=? AND digest=? AND expires>?').get(bearer ? 'cli' : 'session', hash(token), now); }
  finally { db.close(); }
}

export function revokeOwnerCredentials(): void {
  const db = openStore();
  if (!db) return;
  try { db.exec('DELETE FROM credentials'); }
  finally { db.close(); }
  const filename = path.join(ownerDirectory(), 'cli-token');
  if (existsSync(filename)) { assertPrivateFile(filename); unlinkSync(filename); }
}
