import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BookDetail, ChapterReview, ContextSnapshot, Summary } from '../src/lib/contracts';

const dir = mkdtempSync(path.join(tmpdir(), 'ebook-review-test-'));
process.env.EBOOK_DATA_DIR = dir;
let storage: typeof import('../src/lib/server/storage');
let getContext: typeof import('../src/lib/server/knowledge').getContext;
let PATCH: typeof import('../src/app/api/books/[id]/reviews/route').PATCH;
let POST: typeof import('../src/app/api/books/[id]/summaries/route').POST;
before(async () => {
  storage = await import('../src/lib/server/storage');
  ({ getContext } = await import('../src/lib/server/knowledge'));
  ({ PATCH } = await import('../src/app/api/books/[id]/reviews/route'));
  ({ POST } = await import('../src/app/api/books/[id]/summaries/route'));
});
after(() => { storage?.libraryDatabase.close(); rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const book: BookDetail = { id: storage.createBookId(), title: 'Synthetic review', author: 'Test', paragraphCount: 3, chapterCount: 1, createdAt: new Date().toISOString(), analysisThrough: 3, revision: 2, isSample: false, preparedOnly: true,
    chapters: [{ id: 'c1', title: 'One', href: 'one', start: 1, end: 3 }], scenes: [], pages: [],
    paragraphs: [1, 2, 3].map(position => ({ id: `p${position}`, position, chapterId: 'c1', sceneId: 's1', href: 'one', text: `Source ${position}.`, html: `<p>Source ${position}.</p>` })),
    progress: { position: 3, cutoff: 3, zoom: 'text' }, preferences: { font: 'serif', size: 20, theme: 'paper', margins: true, context: false, layered: true, animate: true }, epubUrl: '/synthetic' };
  const summary: Summary = { id: 'recap', level: 'chapter', start: 1, end: 3, text: 'Mara takes a key. Ivo closes the door.', evidence: [{ position: 3, quote: 'Source 3.' }], availableThrough: 3, revision: 2, origin: 'model' };
  const review: ChapterReview = { chapterId: 'c1', start: 1, end: 3, baseText: summary.text, findings: [
    { id: 'key', version: 'draft', kind: 'correction', issue: 'Wrong object.', assessment: 'The object was a map.', reviewedText: 'Mara takes a key.', evidence: [{ position: 1, quote: 'Source 1.' }], edit: { from: 'a key', to: 'a map' }, decision: 'pending' },
    { id: 'door', version: 'suggestion', kind: 'correction', issue: 'Wrong action.', assessment: 'The door was opened.', reviewedText: 'Ivo closes the door.', evidence: [{ position: 2, quote: 'Source 2.' }], edit: { from: 'closes', to: 'opens' }, decision: 'pending' },
    { id: 'alarm', version: 'draft', kind: 'false-alarm', issue: 'Question about actor.', assessment: 'Actor is supported.', reviewedText: 'Mara takes a key.', evidence: [{ position: 1, quote: 'Source 1.' }], decision: 'pending' },
  ] };
  storage.saveBook(book, new Uint8Array([1]));
  storage.saveAnalysis(book.id, { claims: [], summaries: [summary], analysisThrough: 3, revision: 2 });
  storage.saveChapterReview(book.id, 2, review);
  return { book, review, summary };
}
async function patch(id: string, findingId: string, decision: string, overrides = {}) {
  return PATCH(new Request('http://localhost/api/reviews', { method: 'PATCH', body: JSON.stringify({ chapterId: 'c1', findingId, cutoff: 3, revision: 2, decision, ...overrides }) }), { params: Promise.resolve({ id }) });
}

test('decisions persist independently, compose over original, reverse and survive identical reseeding', async () => {
  const { book, review } = fixture();
  assert.deepEqual(getContext(book.id, 2)?.chapterReviews, []);
  const first = await patch(book.id, 'door', 'accepted');
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const next = await patch(book.id, 'key', 'accepted');
  assert.equal(next.status, 200);
  const context = await next.json() as ContextSnapshot;
  assert.equal(context.summaries[0].text, 'Mara takes a map. Ivo opens the door.');
  assert.equal(storage.getAnalysis(book.id).summaries[0].text, review.baseText);
  assert.equal('chapterReviews' in storage.getBook(book.id)!, false);
  assert.equal('chapterReviews' in storage.listBooks().find(b => b.id === book.id)!, false);
  storage.saveChapterReview(book.id, 2, review);
  assert.deepEqual(storage.getChapterReviews(book.id, 2, 3)[0].findings.map(f => f.decision), ['accepted', 'accepted', 'pending']);
  await patch(book.id, 'key', 'accepted');
  await patch(book.id, 'alarm', 'accepted');
  assert.equal(getContext(book.id, 3)?.summaries[0].text, 'Mara takes a map. Ivo opens the door.');
  await patch(book.id, 'key', 'dismissed');
  await patch(book.id, 'door', 'pending');
  assert.equal(getContext(book.id, 3)?.summaries[0].text, review.baseText);
  assert.deepEqual(storage.getChapterReviews(book.id, 2, 3)[0].findings.map(f => f.decision), ['dismissed', 'pending', 'accepted']);
});

test('direct chapter summaries and context show the same accepted text', async () => {
  const { book } = fixture();
  await patch(book.id, 'key', 'accepted');
  const response = await POST(new Request('http://localhost/api/summaries', { method: 'POST', body: JSON.stringify({ level: 'chapter', start: 1, end: 3, cutoff: 3 }) }), { params: Promise.resolve({ id: book.id }) });
  const data = await response.json() as { summary: Summary };
  assert.equal(data.summary.text, getContext(book.id, 3)?.summaries[0].text);
});

test('unread, wrong-book, unknown and stale decisions return indistinguishable errors without changing data', async () => {
  const { book } = fixture();
  const other = fixture();
  const responses = await Promise.all([
    patch(book.id, 'key', 'accepted', { cutoff: 2 }), patch(book.id, 'key', 'accepted', { revision: 1 }),
    patch(book.id, 'hidden-finding', 'accepted'), patch('missing-book', 'key', 'accepted'),
    patch(book.id, 'key', 'accepted', { chapterId: 'other' }), patch(other.book.id, 'hidden-finding', 'accepted'),
  ]);
  for (const response of responses) { assert.equal(response.status, 409); assert.deepEqual(await response.json(), { error: 'Review update unavailable.' }); }
  assert.equal(storage.getChapterReviews(book.id, 2, 3)[0].findings[0].decision, 'pending');
  assert.equal((await patch(book.id, 'key', 'invalid')).status, 400);
  assert.equal((await PATCH(new Request('http://localhost', { method: 'PATCH', body: 'null' }), { params: Promise.resolve({ id: book.id }) })).status, 400);
});

test('seed validates edition, chapter boundary, source evidence, unique spans and overlap', () => {
  const { book, review } = fixture();
  const invalid: ChapterReview[] = [
    { ...review, start: 2 }, { ...review, baseText: 'Unstored recap.' },
    { ...review, findings: [{ ...review.findings[0], evidence: [{ position: 4, quote: 'Source 1.' }] }] },
    { ...review, findings: [{ ...review.findings[0], evidence: [{ position: 1, quote: 'invented' }] }] },
    { ...review, findings: [{ ...review.findings[0], edit: { from: 'missing', to: 'x' } }] },
    { ...review, findings: [review.findings[0], { ...review.findings[1], edit: { from: 'key', to: 'map' } }] },
    { ...review, findings: [{ ...review.findings[2], edit: { from: 'a key', to: 'x' } }] },
  ];
  for (const value of invalid) assert.throws(() => storage.saveChapterReview(book.id, 2, value));
  assert.throws(() => storage.saveChapterReview(book.id, 1, review));
  assert.equal(storage.getChapterReviews(book.id, 2, 3)[0].baseText, review.baseText);
  storage.saveAnalysis(book.id, { claims: [], summaries: [], analysisThrough: 3, revision: 2 });
  assert.deepEqual(storage.getChapterReviews(book.id, 2, 3), []);
});

test('review storage cascades on book deletion', () => {
  const { book } = fixture();
  storage.deleteBook(book.id);
  assert.deepEqual(storage.getChapterReviews(book.id, 2, 3), []);
});

test('draft reviewed text may be the full recap or a complete sentence regardless of finding kind', () => {
  const { book, review } = fixture();
  for (const kind of ['correction', 'detail', 'false-alarm'] as const) {
    for (const reviewedText of [review.baseText, 'Mara takes a key.']) {
      storage.saveChapterReview(book.id, 2, { ...review, findings: [{ ...review.findings[0], kind, reviewedText, edit: undefined }] });
      assert.equal(storage.getChapterReviews(book.id, 2, 3)[0].findings[0].reviewedText, reviewedText);
    }
  }
  assert.throws(() => storage.saveChapterReview(book.id, 2, { ...review, findings: [{ ...review.findings[0], reviewedText: 'takes a key' }] }));
});
