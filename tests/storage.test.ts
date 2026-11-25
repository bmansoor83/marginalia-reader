import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const isolated = mkdtempSync(path.join(tmpdir(), 'ebook-storage-test-'));
process.env.EBOOK_DATA_DIR = isolated;
const modules = Promise.all([import('../src/lib/server/epub'), import('../src/lib/server/sample'), import('../src/lib/server/storage')]);

test('reader state, sanitized EPUB, analysis and resumable job survive storage operations', async () => {
  const [{ importEpub }, { createSampleEpub, sampleClaims, sampleSummaries }, storage] = await modules;
  const { book, sanitizedEpub } = await importEpub(await createSampleEpub(), { isSample: true });
  storage.saveBook(book, sanitizedEpub);
  const library = storage.listBooks();
  assert.equal(library.length, 1);
  assert.equal(library[0].id, book.id);
  assert.equal('paragraphs' in library[0], false);
  assert.deepEqual(storage.getEpub(book.id), sanitizedEpub);

  const updated = storage.updateReader(book.id, { progress: { position: 8, cutoff: 3 } });
  assert.ok(updated);
  assert.equal(updated.progress.position, 8);
  assert.equal(updated.progress.cutoff, 3);
  // A stale tab can save an earlier bookmark without undoing the furthest page reached.
  storage.updateReader(book.id,{advanceOnly:true,progress:{cutoff:9}});
  const olderTab=storage.updateReader(book.id,{advanceOnly:true,progress:{position:2,cutoff:4}});
  assert.equal(olderTab?.progress.position,2);
  assert.equal(olderTab?.progress.cutoff,9);
  storage.saveAnalysis(book.id, { claims: sampleClaims, summaries: sampleSummaries, analysisThrough: 8, revision: 0 });
  assert.equal(storage.getBook(book.id)?.analysisThrough, 8);
  assert.equal(storage.getAnalysis(book.id).claims.length, sampleClaims.length);
  assert.throws(() => storage.saveAnalysis(book.id, { claims: [], summaries: [], analysisThrough: 9, revision: 1 }), /revision or coverage/);

  const timestamp = new Date().toISOString();
  const job = { id: 'job-test', bookId: book.id, target: 12, completedThrough: 4, status: 'queued' as const, revision: 0, createdAt: timestamp, updatedAt: timestamp };
  storage.saveJob(job);
  assert.equal(storage.getJob(job.id)?.completedThrough, 4);
  assert.equal(storage.getBookJob(book.id)?.id, job.id);
  assert.deepEqual(storage.listPendingJobs().map(item => item.id), [job.id]);

  storage.deleteBook(book.id);
  assert.equal(storage.getBook(book.id), null);
  assert.equal(storage.getEpub(book.id), null);
  assert.equal(storage.getJob(job.id), null);
  assert.deepEqual(storage.listPendingJobs(), []);
});

test('sample import API is idempotent and returns a full book detail', async () => {
  const [{ POST }] = await Promise.all([import('../src/app/api/books/sample/route')]);
  const firstResponse = await POST();
  const first = await firstResponse.json() as { book: { id: string; paragraphs: unknown[]; isSample: boolean } };
  const secondResponse = await POST();
  const second = await secondResponse.json() as { book: { id: string; paragraphs: unknown[]; isSample: boolean } };
  assert.equal(firstResponse.status, 201);
  assert.equal(secondResponse.status, 200);
  assert.equal(first.book.id, second.book.id);
  assert.equal(first.book.isSample, true);
  assert.equal(first.book.paragraphs.length, 16);
});

test.after(async () => { const [,, storage] = await modules; storage.libraryDatabase.close(); rmSync(isolated, { recursive: true, force: true }); });
