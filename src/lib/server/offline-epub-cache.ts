import { createHash } from 'node:crypto';
import { getEpub, libraryDatabase, replaceEpub } from './storage';
import { EPUB_OFFLINE_POLICY_VERSION } from './offline-epub-policy';
import { readBoundedArchive, EpubImportBudget } from './epub-import-budget';
import { sanitizeArchiveResources } from './epub';
import { sanitizePackageResources } from './offline-epub-package';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const pending = new Map<string, Promise<Uint8Array | null>>();

async function upgrade(id: string): Promise<Uint8Array | null> {
  // A successful migration rewrites only EPUB bytes. Reimporting would regenerate
  // paragraph anchors and book IDs, invalidating reader progress and evidence.
  for (let attempt = 0; attempt < 2; attempt++) {
    const source = getEpub(id);
    if (!source) return null;
    const sourceHash = digest(source);
    const cached = libraryDatabase.prepare('SELECT version,sha256 FROM epub_offline_policy WHERE book_id=?').get(id);
    if (cached?.version === EPUB_OFFLINE_POLICY_VERSION && cached.sha256 === sourceHash) return source;
    const zip = await readBoundedArchive(source);
    const budget = new EpubImportBudget();
    const mediaTypes = await sanitizePackageResources(zip, budget);
    await sanitizeArchiveResources(zip, new Set(), budget, mediaTypes);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    if (!replaceEpub(id, sourceHash, bytes)) continue;
    libraryDatabase.prepare('INSERT INTO epub_offline_policy(book_id,version,sha256) VALUES(?,?,?) ON CONFLICT(book_id) DO UPDATE SET version=excluded.version,sha256=excluded.sha256').run(id, EPUB_OFFLINE_POLICY_VERSION, digest(bytes));
    return bytes;
  }
  throw new Error('Book content changed while preparing offline resources. Please retry.');
}

/** Share concurrent reads; never serve an unverified legacy archive as fallback. */
export function getOfflineEpub(id: string): Promise<Uint8Array | null> {
  const existing = pending.get(id);
  if (existing) return existing;
  const operation = upgrade(id).finally(() => { pending.delete(id); });
  pending.set(id, operation);
  return operation;
}
