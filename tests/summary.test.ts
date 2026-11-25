import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BookDetail, Claim, Paragraph, Summary, SummaryLevel } from '../src/lib/contracts';
import type { AnalysisProvider } from '../src/lib/server/provider';

const dataDir = mkdtempSync(path.join(tmpdir(), 'ebook-summary-test-'));
process.env.EBOOK_DATA_DIR = dataDir;
let getAnalysis!: typeof import('../src/lib/server/storage').getAnalysis;
let getBook!: typeof import('../src/lib/server/storage').getBook;
let saveAnalysis!: typeof import('../src/lib/server/storage').saveAnalysis;
let saveBook!: typeof import('../src/lib/server/storage').saveBook;
let libraryDatabase!: typeof import('../src/lib/server/storage').libraryDatabase;
let prepareSummary!: typeof import('../src/lib/server/summary').prepareSummary;
let SummaryBudgetError!: typeof import('../src/lib/server/summary').SummaryBudgetError;
let SummaryStaleError!: typeof import('../src/lib/server/summary').SummaryStaleError;
let requestSummary!: typeof import('../src/app/api/books/[id]/summaries/route').POST;
before(async () => {
  ({ getAnalysis, getBook, saveAnalysis, saveBook, libraryDatabase } = await import('../src/lib/server/storage'));
  ({ prepareSummary, SummaryBudgetError, SummaryStaleError } = await import('../src/lib/server/summary'));
  ({ POST: requestSummary } = await import('../src/app/api/books/[id]/summaries/route'));
});
after(() => { libraryDatabase?.close(); rmSync(dataDir, { recursive: true, force: true }); });

function makeBook(count = 30, isSample = false): BookDetail {
  const id = randomUUID();
  const chapters = [{ id: 'c1', title: 'One', href: 'c1.xhtml', start: 1, end: Math.min(15, count) }, ...(count > 15 ? [{ id: 'c2', title: 'Two', href: 'c2.xhtml', start: 16, end: count }] : [])];
  const scenes = Array.from({ length: Math.ceil(count / 5) }, (_, index) => {
    const start = index * 5 + 1, end = Math.min(count, start + 4);
    return { id: `s${index + 1}`, chapterId: start <= 15 ? 'c1' : 'c2', start, end };
  });
  const paragraphs = Array.from({ length: count }, (_, index) => {
    const position = index + 1;
    return { id: `p${position}`, position, chapterId: position <= 15 ? 'c1' : 'c2', sceneId: `s${Math.ceil(position / 5)}`, href: `c${position <= 15 ? 1 : 2}.xhtml#p${position}`, text: `Nora walks along the north path at marker ${position}.`, html: '' };
  });
  return { id, title: `Summary fixture ${id}`, author: 'Test', paragraphCount: count, chapterCount: chapters.length, createdAt: new Date().toISOString(), analysisThrough: count, revision: 0, isSample,
    chapters, scenes, paragraphs, pages: [], progress: { position: 1, cutoff: 0, zoom: 'text' }, preferences: { font: 'serif', size: 20, theme: 'system', margins: true, context: false, layered: true, animate: true }, epubUrl: `/api/books/${id}/content` };
}

class FakeProvider implements AnalysisProvider {
  readonly model = 'summary-test';
  readonly calls: Array<{ level: SummaryLevel; positions: number[]; claims: Claim[] }> = [];
  onCall?: () => void;
  async extract() { return []; }
  async review() { return []; }
  async summarize(level: SummaryLevel, paragraphs: Paragraph[], claims: Claim[]) {
    this.onCall?.();
    this.calls.push({ level, positions: paragraphs.map(item => item.position), claims });
    return `${level} synopsis: ${paragraphs.map(item => item.text).join(' ').slice(0, 300)}`;
  }
  async reviewSummary() { return true; }
}

function sourceSummary(book: BookDetail, level: Summary['level'], start: number, end: number, text = `prepared ${level} ${start}-${end}`): Summary {
  return { id: randomUUID(), level, start, end, text, evidence: Array.from({ length: end - start + 1 }, (_, i) => ({ position: start + i, quote: book.paragraphs[start + i - 1].text })), availableThrough: end, revision: book.revision, origin: 'sample' };
}
function persist(book: BookDetail, summaries: Summary[] = [], claims: Claim[] = []) {
  saveBook(book, new Uint8Array([1, 2, 3]));
  saveAnalysis(book.id, { claims, summaries, analysisThrough: book.paragraphCount, revision: book.revision });
}

test('book summary over 24 paragraphs completes through bounded resumable reductions', async () => {
  const book = makeBook(); persist(book);
  const provider = new FakeProvider();
  let result: Awaited<ReturnType<typeof prepareSummary>> | undefined;
  let calls = 0;
  for (let attempt = 0; attempt < 10 && !result; attempt++) {
    try { result = await prepareSummary({ bookId: book.id, level: 'book', start: 1, end: 30, cutoff: 30 }, { provider, workLimit: 8 }); }
    catch (error) {
      assert.ok(error instanceof SummaryBudgetError);
      assert.equal(error.progress.limit, 8);
      assert.equal(error.progress.resumable, true);
      assert.ok(error.progress.completed <= 8);
    }
    assert.ok(provider.calls.length - calls <= 8, 'each retry performs at most the configured number of new summary nodes');
    calls = provider.calls.length;
  }
  assert.ok(result, 'bounded retries eventually return the 30-paragraph book summary');
  assert.equal(result.summary.level, 'book');
  assert.deepEqual([result.summary.start, result.summary.end, result.summary.availableThrough], [1, 30, 30]);
  assert.equal(result.summary.evidence.length, 30);
  assert.ok(result.summary.evidence.every(e => book.paragraphs[e.position - 1].text.includes(e.quote)));
  assert.deepEqual(new Set(provider.calls.map(call => call.level)), new Set(['paragraph', 'scene', 'chapter', 'book']));
  assert.ok(getAnalysis(book.id).summaries.some(summary => summary.level === 'chapter' && summary.start === 1 && summary.end === 15));
  assert.ok(getAnalysis(book.id).summaries.some(summary => summary.level === 'scene' && summary.start === 26 && summary.end === 30));
});

test('partial cutoff never consumes a later eligible claim or later-position child', async () => {
  const book = makeBook();
  const lateClaim: Claim = { id: 'late-claim', subject: 'Nora', subjectKind: 'person', predicate: 'sees', object: 'marker', objectKind: 'object', kind: 'event', attribution: 'narrator', text: 'Nora sees marker 26.', evidence: [{ position: 26, quote: book.paragraphs[25].text }], availableThrough: 26, revision: 0 };
  persist(book, [], [lateClaim]);
  const provider = new FakeProvider();
  let result: Awaited<ReturnType<typeof prepareSummary>> | undefined;
  for (let attempt = 0; attempt < 4 && !result; attempt++) {
    try { result = await prepareSummary({ bookId: book.id, level: 'book', start: 1, end: 25, cutoff: 25 }, { provider, workLimit: 32 }); }
    catch (error) { assert.ok(error instanceof SummaryBudgetError); }
  }
  assert.ok(result);
  assert.equal(result.summary.end, 25);
  assert.ok(result.summary.evidence.every(e => e.position <= 25));
  assert.ok(provider.calls.every(call => call.claims.every(claim => claim.availableThrough <= Math.max(...call.positions))));
  assert.equal(provider.calls.flatMap(call => call.claims).some(claim => claim.id === 'late-claim'), false);
});

test('an exact prepared demo cache is available without a configured provider', async () => {
  const book = makeBook(2, true);
  const cache = sourceSummary(book, 'scene', 1, 2, 'A prepared source-matched scene summary.');
  persist(book, [cache]);
  const result = await prepareSummary({ bookId: book.id, level: 'scene', start: 1, end: 2, cutoff: 2 });
  assert.equal(result.summary.id, cache.id);
  assert.equal(result.summary.origin, 'sample');
  assert.equal(getBook(book.id)?.id, book.id);
});

test('summary route serves an exact long-range cache rather than rejecting the request by length', async () => {
  const book = makeBook(30, true);
  const cached = sourceSummary(book, 'book', 1, 30, 'The prepared book-so-far synopsis.');
  persist(book, [cached]);
  const response = await requestSummary(new Request('http://localhost/api/books/book/summaries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ level: 'book', start: 1, end: 30, cutoff: 30 }) }), { params: Promise.resolve({ id: book.id }) });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.summary.id, cached.id);
});

test('prepared children are reused and child availability cannot exceed its own range', async () => {
  const book = makeBook(2);
  const p1 = sourceSummary(book, 'paragraph', 1, 1);
  const p2 = sourceSummary(book, 'paragraph', 2, 2);
  persist(book, [p1, p2]);
  const provider = new FakeProvider();
  const result = await prepareSummary({ bookId: book.id, level: 'scene', start: 1, end: 2, cutoff: 2 }, { provider, workLimit: 5 });
  assert.equal(result.summary.level, 'scene');
  assert.equal(result.summary.origin, 'model', 'prepared sample-origin children do not label newly generated real-book prose as sample content');
  assert.deepEqual(provider.calls.map(call => call.level), ['scene']);

  const polluted = { ...sourceSummary(book, 'paragraph', 1, 1), availableThrough: 2 };
  persist(book, [polluted, p2]);
  const secondProvider = new FakeProvider();
  await prepareSummary({ bookId: book.id, level: 'scene', start: 1, end: 2, cutoff: 2 }, { provider: secondProvider, workLimit: 5 });
  assert.ok(!getAnalysis(book.id).summaries.some(item => item.level === 'scene' && item.start === 1 && item.end === 2 && item.availableThrough > 2));
});

test('revision change during a provider wait prevents summary checkpoint publication', async () => {
  const book = makeBook(1); persist(book);
  const provider = new FakeProvider();
  provider.onCall = () => { saveBook({ ...book, revision: 1 }, new Uint8Array([1, 2, 3])); };
  await assert.rejects(() => prepareSummary({ bookId: book.id, level: 'paragraph', start: 1, end: 1, cutoff: 1 }, { provider }), SummaryStaleError);
  assert.equal(getAnalysis(book.id).summaries.length, 0);
});

test('a cancelled request cannot publish even when its provider ignores cancellation', async () => {
  const book = makeBook(1); persist(book);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const provider = new FakeProvider();
  provider.summarize = async () => { await gate; return 'late summary'; };
  const controller = new AbortController();
  const pending = prepareSummary({ bookId: book.id, level: 'paragraph', start: 1, end: 1, cutoff: 1, signal: controller.signal }, { provider });
  await new Promise(resolve => setTimeout(resolve, 5));
  controller.abort(); release();
  await assert.rejects(() => pending, { name: 'AbortError' });
  assert.equal(getAnalysis(book.id).summaries.length, 0);
});

test('a published trial only returns its prepared summaries, including at a rewind', async () => {
  const book = { ...makeBook(3), preparedOnly: true };
  const ready = sourceSummary(book, 'chapter', 1, 2, 'Nora reaches the bend.');
  const late = { ...sourceSummary(book, 'scene', 1, 2), availableThrough: 3 };
  persist(book, [ready, late]);
  const read = async (level: SummaryLevel, end: number, cutoff: number) => {
    const r = await requestSummary(new Request('http://localhost/test', { method: 'POST', body: JSON.stringify({level,start:1,end,cutoff}) }), { params: Promise.resolve({ id: book.id }) });
    assert.equal(r.status, 200); return (await r.json()).summary;
  };
  assert.deepEqual(await read('chapter', 2, 2), ready);
  assert.equal(await read('scene', 2, 2), null);
  assert.equal(await read('scene', 2, 3), null, 'a later reading boundary cannot validate a range that depended on later text');
  assert.equal(await read('book', 1, 1), null);
  assert.equal(getAnalysis(book.id).summaries.length, 2);
});
