import { DatabaseSync } from 'node:sqlite';
import { constants, mkdtempSync, writeFileSync, rmSync, renameSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { AnalysisJob, BookDetail, BookSummary, ChapterFinding, ChapterReview, Claim, ConnectionEvent, PeoplePlaceFact, ReaderPreferences, ReaderProgress, Summary } from '../contracts';
import { z } from 'zod';
import {visualAssertionSchema} from './visual-assertion';
import {openReaderState} from './reader-state';
import {assertLibraryDatabaseFiles, libraryEpubFiles} from './epub-files';
import {trustedSanitizedImport} from './epub-provenance';

const liveDir = path.join(process.cwd(), '.data');
const configuredDir = path.resolve(process.env.EBOOK_DATA_DIR || liveDir);
// Static imports may open storage before a test sets its own EBOOK_DATA_DIR.
function testLibraryDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'margin-test-library-'));
  process.once('exit', () => rmSync(dir, {recursive:true, force:true}));
  return dir;
}
const epubFiles = libraryEpubFiles(process.env.NODE_TEST_CONTEXT && configuredDir === liveDir ? testLibraryDir() : configuredDir);
const dataDir = epubFiles.library;
assertLibraryDatabaseFiles(dataDir);
const db = new DatabaseSync(path.join(dataDir, 'library.sqlite'));
if (process.env.NODE_TEST_CONTEXT) process.prependOnceListener('exit', () => { if (db.isOpen) db.close(); });
// Route/build workers can initialize the same fresh library concurrently.
db.exec('PRAGMA busy_timeout=5000;');
db.exec(`PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, detail TEXT NOT NULL, epub_path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS analysis (book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chapter_reviews (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, chapter_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(book_id,revision,chapter_id));
CREATE TABLE IF NOT EXISTS people_places (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(book_id,revision));
CREATE TABLE IF NOT EXISTS connection_events (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(book_id,revision));
CREATE TABLE IF NOT EXISTS epub_offline_policy (book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, version INTEGER NOT NULL, sha256 TEXT NOT NULL);`);

const parse = <T>(value: string): T => JSON.parse(value) as T;
const readerState=openReaderState(db);

function removeEpubArtifact(id: string, file: string): void {
  const target = epubFiles.target(id);
  if (path.dirname(file) !== epubFiles.root || (file !== target && !file.startsWith(`${target}.`))) throw Error('Unsafe EPUB cleanup path');
  rmSync(file, { force: true });
}

export function listBooks(): BookSummary[] {
  return (db.prepare("SELECT detail FROM books ORDER BY json_extract(detail, '$.createdAt') DESC").all() as { detail: string }[])
    .map(row => {
      const book = parse<BookSummary>(row.detail);
      const { id, title, author, paragraphCount, chapterCount, createdAt, analysisThrough, revision, isSample } = book;
      return { id, title, author, paragraphCount, chapterCount, createdAt, analysisThrough, revision, isSample };
    });
}

export function getBook(id: string): BookDetail | null {
  const row=db.prepare('SELECT detail,progress,preferences FROM books JOIN reader_state ON book_id=id WHERE id=?').get(id);
  return row ? {...parse<Omit<BookDetail,'progress'|'preferences'>>(String(row.detail)),progress:parse<ReaderProgress>(String(row.progress)),preferences:parse<ReaderPreferences>(String(row.preferences))} : null;
}

export function saveBook(book: BookDetail, epubBytes: Uint8Array): void {
  const target = epubFiles.target(book.id);
  // Sample installation may race across tabs; keep one local copy per bundled title.
  if (book.isSample && db.prepare("SELECT 1 AS found FROM books WHERE json_extract(detail, '$.isSample')=1 AND json_extract(detail, '$.title')=? LIMIT 1").get(book.title)) return;
  const temp = `${target}.${randomUUID()}.tmp`;
  const backup = `${target}.${randomUUID()}.bak`;
  let hadPrevious = false;
  let installed = false;
  let committed = false;
  // Validate before opening any path, including an existing symlink or hard link.
  epubFiles.existingTarget(book.id);
  writeFileSync(temp, epubBytes, { mode: 0o600, flag: 'wx' });
  try {
    db.exec('BEGIN IMMEDIATE');
    const previous = epubFiles.existingTarget(book.id);
    if (previous) { copyFileSync(previous, backup, constants.COPYFILE_EXCL); hadPrevious = true; }
    renameSync(temp, target);
    installed = true;
    const {progress,preferences,...detail}=book;
    db.prepare('INSERT INTO books(id,detail,epub_path) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET detail=excluded.detail, epub_path=excluded.epub_path').run(book.id, JSON.stringify(detail), epubFiles.storedPath(book.id));
    readerState.install(book.id,book.paragraphCount,{progress,preferences});
    const provenance = trustedSanitizedImport(epubBytes);
    if (provenance) db.prepare('INSERT INTO epub_offline_policy(book_id,version,sha256) VALUES(?,?,?) ON CONFLICT(book_id) DO UPDATE SET version=excluded.version,sha256=excluded.sha256').run(book.id, provenance.version, provenance.sha256);
    else db.prepare('DELETE FROM epub_offline_policy WHERE book_id=?').run(book.id);
    db.exec('COMMIT');
    committed = true;
  } catch (error) {
    try {
      if (installed) {
        epubFiles.target(book.id);
        if (hadPrevious) renameSync(backup, target);
        else removeEpubArtifact(book.id, target);
      }
    } finally { try { db.exec('ROLLBACK'); } catch { /* transaction may already be closed */ } }
    removeEpubArtifact(book.id, temp);
    if (hadPrevious) removeEpubArtifact(book.id, backup);
    throw error;
  }
  // Cleanup cannot turn a committed database operation into a rolled-back file.
  if (committed && hadPrevious) removeEpubArtifact(book.id, backup);
}

export function deleteBook(id: string): void {
  db.exec('BEGIN IMMEDIATE');
  let file: string | null = null, removed: string | undefined;
  try {
    const row = db.prepare('SELECT epub_path FROM books WHERE id=?').get(id) as { epub_path: string } | undefined;
    if (row) {
      file = epubFiles.existing(id, row.epub_path);
      if (file) { const staging = `${file}.${randomUUID()}.deleted`; renameSync(file, staging); removed = staging; }
      db.prepare('DELETE FROM books WHERE id=?').run(id);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { if (removed && file) { epubFiles.target(id); renameSync(removed, file); } }
    finally { try { db.exec('ROLLBACK'); } catch { /* already closed */ } }
    throw error;
  }
  if (removed) removeEpubArtifact(id, removed);
}

export function updateReader(id: string, update: { advanceOnly?: boolean; progress?: Partial<ReaderProgress>; preferences?: Partial<ReaderPreferences> }) {
  return readerState.update(id,update);
}

export function getEpub(id: string): Uint8Array | null {
  const row = db.prepare('SELECT epub_path FROM books WHERE id=?').get(id) as { epub_path: string } | undefined;
  if (!row) return null;
  return epubFiles.read(id, row.epub_path);
}

/** Replace only the EPUB bytes observed by a migration; retain all reader and book state. */
export function replaceEpub(id: string, expectedSha256: string, epubBytes: Uint8Array): boolean {
  db.exec('BEGIN IMMEDIATE');
  let temp: string | undefined;
  let tempCreated = false;
  let backup: string | undefined;
  let backedUp = false;
  let installed = false;
  let committed = false;
  try {
    const row = db.prepare('SELECT epub_path FROM books WHERE id=?').get(id) as { epub_path: string } | undefined;
    const current = row && epubFiles.read(id, row.epub_path);
    if (!current || createHash('sha256').update(current).digest('hex') !== expectedSha256) { db.exec('ROLLBACK'); return false; }
    const target = epubFiles.target(id);
    temp = `${target}.${randomUUID()}.tmp`;
    backup = `${target}.${randomUUID()}.bak`;
    writeFileSync(temp, epubBytes, { mode: 0o600, flag: 'wx' });
    tempCreated = true;
    epubFiles.existingTarget(id);
    copyFileSync(target, backup, constants.COPYFILE_EXCL);
    backedUp = true;
    renameSync(temp, target);
    installed = true;
    db.prepare('UPDATE books SET epub_path=? WHERE id=?').run(epubFiles.storedPath(id), id);
    db.exec('COMMIT');
    committed = true;
    return true;
  } catch (error) {
    try { if (installed && backup) { epubFiles.target(id); renameSync(backup, epubFiles.target(id)); } }
    finally { try { db.exec('ROLLBACK'); } catch { /* already closed */ } }
    throw error;
  } finally {
    if (temp && tempCreated) removeEpubArtifact(id, temp);
    if (backup && backedUp && (committed || !installed)) removeEpubArtifact(id, backup);
  }
}

export function saveAnalysis(id: string, value: { claims: Claim[]; summaries: Summary[]; analysisThrough: number; revision: number; readingPointRecaps?: boolean }): void {
  if (!getBook(id)) throw new Error('Book not found');
  const book = getBook(id)!;
  if (value.revision !== book.revision || value.analysisThrough < 0 || value.analysisThrough > book.paragraphCount) throw new Error('Analysis revision or coverage is invalid');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO analysis(book_id,data) VALUES(?,?) ON CONFLICT(book_id) DO UPDATE SET data=excluded.data').run(id, JSON.stringify(value));
    db.prepare("UPDATE books SET detail=json_set(detail,'$.analysisThrough',?,'$.revision',?) WHERE id=?").run(value.analysisThrough,value.revision,id);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function getAnalysis(id: string): { claims: Claim[]; summaries: Summary[]; analysisThrough: number; revision: number; readingPointRecaps?: boolean } {
  const row = db.prepare('SELECT data FROM analysis WHERE book_id=?').get(id) as { data: string } | undefined;
  return row ? parse(row.data) : { claims: [], summaries: [], analysisThrough: 0, revision: 0 };
}

export function saveJob(job: AnalysisJob): void {
  if (!getBook(job.bookId)) throw new Error('Book not found');
  db.prepare('INSERT INTO jobs(id,book_id,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(job.id, job.bookId, JSON.stringify(job));
}
export function getJob(id: string): AnalysisJob | null {
  const row = db.prepare('SELECT data FROM jobs WHERE id=?').get(id) as { data: string } | undefined;
  return row ? parse(row.data) : null;
}
export function getBookJob(bookId: string): AnalysisJob | null {
  const row = db.prepare('SELECT data FROM jobs WHERE book_id=? ORDER BY rowid DESC LIMIT 1').get(bookId) as { data: string } | undefined;
  return row ? parse(row.data) : null;
}
export function listPendingJobs(): AnalysisJob[] {
  return (db.prepare("SELECT data FROM jobs WHERE json_extract(data,'$.status') IN ('queued','running') ORDER BY rowid").all() as { data: string }[]).map(row => parse(row.data));
}

export function createBookId(): string { return randomUUID(); }

const peoplePlaceSchema = z.object({
  visual:visualAssertionSchema.nullable().optional(),
  entityId: z.string().trim().min(1), kind: z.enum(['person', 'group', 'place', 'object', 'animal']), name: z.string().trim().min(1),
  role: z.enum(['introduction', 'detail', 'alias', 'alternate-name', 'scene-location', 'mentioned-place', 'scene-exit']), text: z.string().trim().min(1),
  availableThrough: z.number().int().positive(),
  evidence: z.array(z.object({ position: z.number().int().positive(), quote: z.string().refine(value => value.trim().length > 0) }).strict()).min(1),
}).strict();
const sourceName = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

function validatePeoplePlaces(book: BookDetail, entries: PeoplePlaceFact[]) {
  const paragraphs = new Map(book.paragraphs.map(p => [p.position, p.text]));
  const identities = new Map<string, { kind: PeoplePlaceFact['kind']; names: Set<string> }>();
  // Stable sort preserves seed order for aliases revealed at the same position.
  entries.sort((a, b) => a.availableThrough - b.availableThrough);
  for (const fact of entries) {
    if (fact.availableThrough > book.paragraphCount || fact.evidence.some(e => e.position > fact.availableThrough || !paragraphs.get(e.position)?.includes(e.quote))) throw Error('Invalid people and places evidence.');
    const identity = identities.get(fact.entityId);
    const name = sourceName(fact.name);
    if (fact.role === 'introduction') {
      if (identity) throw Error('Invalid people and places introduction.');
      identities.set(fact.entityId, { kind: fact.kind, names: new Set([name]) });
    } else {
      if (!identity || identity.kind !== fact.kind) throw Error('Invalid people and places identity.');
      if (fact.role === 'alias' || fact.role === 'alternate-name') {
        if (!fact.evidence.some(e => sourceName(e.quote).includes(name))) throw Error('Invalid people and places alias.');
        identity.names.add(name);
      } else if (!identity.names.has(name)) throw Error('Unrevealed people and places name.');
    }
    if ((fact.role === 'scene-location' || fact.role === 'mentioned-place' || fact.role === 'scene-exit') && fact.kind !== 'place') throw Error('Invalid people and places location.');
  }
}

/** Replace only this edition's curated facts. Validation and replacement are atomic. */
export function savePeoplePlaces(bookId: string, revision: number, input: PeoplePlaceFact[]): void {
  const entries: PeoplePlaceFact[] = z.array(peoplePlaceSchema).parse(input);
  db.exec('BEGIN IMMEDIATE');
  try {
    const book = getBook(bookId);
    if (!book || !Number.isInteger(revision) || book.revision !== revision) throw Error('Invalid people and places edition.');
    validatePeoplePlaces(book, entries);
    const connections = getConnections(bookId, revision);
    if (connections !== undefined) validateConnections(book, connections, entries);
    db.prepare('INSERT INTO people_places(book_id,revision,data) VALUES(?,?,?) ON CONFLICT(book_id,revision) DO UPDATE SET data=excluded.data').run(bookId, revision, JSON.stringify(entries));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Undefined distinguishes automatic context from an explicitly curated, possibly empty edition. */
export function getPeoplePlaces(bookId: string, revision: number): PeoplePlaceFact[] | undefined {
  if (getBook(bookId)?.revision !== revision) return undefined;
  const row = db.prepare('SELECT data FROM people_places WHERE book_id=? AND revision=?').get(bookId, revision) as { data: string } | undefined;
  return row ? parse<PeoplePlaceFact[]>(row.data) : undefined;
}

const connectionSchema = z.object({
  fromId: z.string().trim().min(1), toId: z.string().trim().min(1), label: z.string().trim().min(1), text: z.string().trim().min(1),
  availableThrough: z.number().int().positive(),
  evidence: z.array(z.object({ position: z.number().int().positive(), quote: z.string().refine(value => value.trim().length > 0) }).strict()).min(1),
}).strict();

function validateConnections(book: BookDetail, events: ConnectionEvent[], facts: PeoplePlaceFact[]): void {
  const introductions = new Map(facts.filter(f => f.role === 'introduction').map(f => [f.entityId, f.availableThrough]));
  const paragraphs = new Map(book.paragraphs.map(p => [p.position, p.text]));
  const changes = new Set<string>();
  for (const event of events) {
    if (event.fromId === event.toId || !introductions.has(event.fromId) || !introductions.has(event.toId)
      || introductions.get(event.fromId)! > event.availableThrough || introductions.get(event.toId)! > event.availableThrough
      || event.availableThrough > book.paragraphCount || event.evidence.some(e => e.position > event.availableThrough || !paragraphs.get(e.position)?.includes(e.quote))) throw Error('Invalid connection endpoints or evidence.');
    const change = JSON.stringify([event.fromId, event.toId, event.availableThrough, event.label, event.text]);
    if (changes.has(change)) throw Error('Duplicate connection change.');
    changes.add(change);
  }
}

/** Replace this edition's graph events without changing source, analysis, reviews or reader state. */
export function saveConnections(bookId: string, revision: number, input: ConnectionEvent[]): void {
  const events: ConnectionEvent[] = z.array(connectionSchema).parse(input);
  events.sort((a, b) => a.availableThrough - b.availableThrough);
  db.exec('BEGIN IMMEDIATE');
  try {
    const book = getBook(bookId);
    const facts = getPeoplePlaces(bookId, revision);
    if (!book || !Number.isInteger(revision) || book.revision !== revision || facts === undefined) throw Error('Invalid connection edition.');
    validateConnections(book, events, facts);
    db.prepare('INSERT INTO connection_events(book_id,revision,data) VALUES(?,?,?) ON CONFLICT(book_id,revision) DO UPDATE SET data=excluded.data').run(bookId, revision, JSON.stringify(events));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Publish both reviewed aids and their actual coverage together; never change reading progress. */
export function installReviewedStoryAids(bookId: string, revision: number, start: number, end: number, inputFacts: PeoplePlaceFact[], inputEvents: ConnectionEvent[]) {
  const facts = z.array(peoplePlaceSchema).parse(inputFacts);
  const events = z.array(connectionSchema).parse(inputEvents).sort((a,b)=>a.availableThrough-b.availableThrough);
  db.exec('BEGIN IMMEDIATE');
  try {
    const book = getBook(bookId);
    if (!book || book.revision !== revision || !Number.isInteger(start) || !Number.isInteger(end)
        || start < 1 || end < start || end > book.paragraphCount
        || [...facts, ...events].some(item=>item.availableThrough < start || item.availableThrough > end || item.evidence.some(e=>e.position < start))) throw Error('Invalid story aid range.');
    validatePeoplePlaces(book, facts);
    validateConnections(book, events, facts);
    db.prepare('INSERT OR REPLACE INTO people_places(book_id,revision,data) VALUES(?,?,?)').run(bookId,revision,JSON.stringify(facts));
    db.prepare('INSERT OR REPLACE INTO connection_events(book_id,revision,data) VALUES(?,?,?)').run(bookId,revision,JSON.stringify(events));
    db.prepare("UPDATE books SET detail=json_set(detail,'$.storyAidsRange',json(?)) WHERE id=?").run(JSON.stringify({start,end,revision}),bookId);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Undefined means this edition has no curated graph installed; [] means an explicitly empty graph. */
export function getConnections(bookId: string, revision: number): ConnectionEvent[] | undefined {
  if (getBook(bookId)?.revision !== revision) return undefined;
  const row = db.prepare('SELECT data FROM connection_events WHERE book_id=? AND revision=?').get(bookId, revision) as { data: string } | undefined;
  return row ? parse<ConnectionEvent[]>(row.data) : undefined;
}

const findingSchema = z.object({
  id: z.string().trim().min(1), version: z.enum(['draft', 'suggestion']), kind: z.enum(['correction', 'detail', 'false-alarm']),
  issue: z.string().trim().min(1), assessment: z.string().trim().min(1), reviewedText: z.string().min(1),
  evidence: z.array(z.object({ position: z.number().int().positive(), quote: z.string().refine(value => value.trim().length > 0) }).strict()).min(1),
  edit: z.object({ from: z.string().min(1), to: z.string() }).strict().optional(),
  decision: z.enum(['pending', 'accepted', 'dismissed']),
}).strict();
const reviewSchema = z.object({ chapterId: z.string().min(1), start: z.number().int().positive(), end: z.number().int().positive(), baseText: z.string().min(1), findings: z.array(findingSchema) }).strict();

function validateChapterReview(bookId: string, revision: number, review: ChapterReview, state?: { book: BookDetail | null; analysis: ReturnType<typeof getAnalysis> }): void {
  const book = state ? state.book : getBook(bookId);
  const analysis = state ? state.analysis : getAnalysis(bookId);
  const chapter = book?.chapters.find(c => c.id === review.chapterId);
  const summary = analysis.summaries.find(s => s.level === 'chapter' && s.start === review.start && s.end === review.end && s.revision === revision && s.availableThrough <= review.end);
  if (!book || book.revision !== revision || analysis.revision !== revision || !chapter || chapter.start !== review.start || chapter.end !== review.end || !summary || summary.text !== review.baseText || !summary.evidence.length || summary.evidence.some(e => e.position < review.start || e.position > summary.availableThrough || !e.quote.trim() || !book.paragraphs.find(p => p.position === e.position)?.text.includes(e.quote))) throw Error('Invalid chapter review.');
  const ids = new Set<string>();
  const spans: { start: number; end: number }[] = [];
  const sentences = Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(review.baseText), s => s.segment.trim());
  for (const finding of review.findings) {
    if (ids.has(finding.id) || finding.evidence.some(e => e.position < review.start || e.position > review.end || !book.paragraphs.find(p => p.position === e.position)?.text.includes(e.quote))) throw Error('Invalid chapter review.');
    ids.add(finding.id);
    if (finding.version === 'draft' && finding.reviewedText !== review.baseText && !sentences.includes(finding.reviewedText)) throw Error('Invalid chapter review.');
    if (finding.kind === 'false-alarm' && finding.edit) throw Error('Invalid chapter review.');
    if (finding.edit) {
      const start = review.baseText.indexOf(finding.edit.from);
      if (start < 0 || review.baseText.indexOf(finding.edit.from, start + 1) >= 0) throw Error('Invalid chapter review.');
      const end = start + finding.edit.from.length;
      if (spans.some(s => start < s.end && end > s.start)) throw Error('Overlapping chapter edits.');
      spans.push({ start, end });
    }
  }
}

/** Store review material separately from source books; identical reseeds retain reader choices. */
export function saveChapterReview(bookId: string, revision: number, input: ChapterReview): void {
  const review: ChapterReview = reviewSchema.parse(input);
  db.exec('BEGIN IMMEDIATE');
  try {
    validateChapterReview(bookId, revision, review);
    const row = db.prepare('SELECT data FROM chapter_reviews WHERE book_id=? AND revision=? AND chapter_id=?').get(bookId, revision, review.chapterId) as { data: string } | undefined;
    if (row) {
      const previous = parse<ChapterReview>(row.data);
      const material = (finding: ChapterFinding) => ({ ...finding, decision: 'pending' });
      for (const finding of review.findings) {
        const prior = previous.findings.find(f => f.id === finding.id);
        if (previous.baseText === review.baseText && prior && JSON.stringify(material(prior)) === JSON.stringify(material(finding))) finding.decision = prior.decision;
      }
    }
    db.prepare('INSERT INTO chapter_reviews(book_id,revision,chapter_id,data) VALUES(?,?,?,?) ON CONFLICT(book_id,revision,chapter_id) DO UPDATE SET data=excluded.data').run(bookId, revision, review.chapterId, JSON.stringify(review));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** A review is eligible only after its entire chapter and its base summary are visible. */
export function getChapterReviews(bookId: string, revision: number, cutoff: number, state?: { book: BookDetail; analysis: ReturnType<typeof getAnalysis> }): ChapterReview[] {
  const rows = db.prepare('SELECT data FROM chapter_reviews WHERE book_id=? AND revision=? ORDER BY chapter_id').all(bookId, revision) as { data: string }[];
  if (!rows.length) return [];
  const analysis = state ? state.analysis : getAnalysis(bookId);
  const book = state ? state.book : getBook(bookId);
  if (book?.revision !== revision || analysis.revision !== revision) return [];
  return rows.map(row => parse<ChapterReview>(row.data)).filter(review => {
    if (review.end > cutoff || !analysis.summaries.some(s => s.level === 'chapter' && s.start === review.start && s.end === review.end && s.revision === revision && s.availableThrough <= cutoff && s.evidence.length > 0 && s.evidence.every(e => e.position <= cutoff))) return false;
    try { validateChapterReview(bookId, revision, review, { book, analysis }); return true; } catch { return false; }
  });
}

/** Compose accepted edits against fixed offsets in the original, independent of decision order. */
export function reviewedChapterText(review: ChapterReview): string {
  const edits = review.findings.filter(f => f.decision === 'accepted' && f.edit).map(f => ({ ...f.edit!, start: review.baseText.indexOf(f.edit!.from) })).sort((a, b) => b.start - a.start);
  return edits.reduce((text, edit) => text.slice(0, edit.start) + edit.to + text.slice(edit.start + edit.from.length), review.baseText);
}

export function decideChapterFinding(bookId: string, revision: number, cutoff: number, chapterId: string, findingId: string, decision: ChapterFinding['decision']): boolean {
  if (!Number.isInteger(revision) || !Number.isInteger(cutoff) || cutoff < 0 || !['pending', 'accepted', 'dismissed'].includes(decision)) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const book = getBook(bookId);
    const review = book && cutoff <= book.paragraphCount ? getChapterReviews(bookId, revision, cutoff).find(r => r.chapterId === chapterId) : undefined;
    const finding = review?.findings.find(f => f.id === findingId);
    if (!review || !finding) { db.exec('ROLLBACK'); return false; }
    finding.decision = decision;
    db.prepare('UPDATE chapter_reviews SET data=? WHERE book_id=? AND revision=? AND chapter_id=?').run(JSON.stringify(review), bookId, revision, chapterId);
    db.exec('COMMIT');
    return true;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

// Shared local database for bounded chapter builds; the job tables have the same book lifetime.
export { db as libraryDatabase };
