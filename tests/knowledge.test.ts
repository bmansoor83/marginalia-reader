import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { BookDetail, Claim, Summary } from '../src/lib/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'ebook-knowledge-test-'));
process.env.EBOOK_DATA_DIR = dataDir;
let createBookId!: typeof import('../src/lib/server/storage').createBookId;
let saveAnalysis!: typeof import('../src/lib/server/storage').saveAnalysis;
let saveBook!: typeof import('../src/lib/server/storage').saveBook;
let libraryDatabase!: typeof import('../src/lib/server/storage').libraryDatabase;
let projectKnowledge!: typeof import('../src/lib/server/knowledge').projectKnowledge;
before(async () => {
  ({ createBookId, saveAnalysis, saveBook, libraryDatabase } = await import('../src/lib/server/storage'));
  ({ projectKnowledge } = await import('../src/lib/server/knowledge'));
});
after(() => { libraryDatabase?.close(); rmSync(dataDir, { recursive: true, force: true }); });

function fixture(): BookDetail {
  return { id: createBookId(), title: 'Fixture', author: 'Test', paragraphCount: 3, chapterCount: 1, createdAt: new Date().toISOString(), analysisThrough: 3, revision: 2, isSample: false,
    chapters: [{ id: 'c1', title: 'Chapter 1', href: 'c1.xhtml', start: 1, end: 3 }], scenes: [{ id: 's1', chapterId: 'c1', start: 1, end: 3 }],
    paragraphs: [1, 2, 3].map(position => ({ id: `p${position}`, position, chapterId: 'c1', sceneId: 's1', href: `c1.xhtml#p${position}`, text: `Paragraph ${position}.`, html: `<p>Paragraph ${position}.</p>` })),
    pages: [], progress: { position: 1, cutoff: 0, zoom: 'text' }, preferences: { font: 'serif', size: 20, theme: 'system', margins: true, context: false, layered: true, animate: true }, epubUrl: `/api/books/${Math.random()}/content` };
}

test('context projection filters future claims, summaries, identities, and graph edges before deriving entities', () => {
  const book = fixture(); saveBook(book, new Uint8Array([1, 2, 3]));
  const early: Claim = { id: 'early', subject: 'Mara', subjectKind: 'person', predicate: 'holds', object: 'key', objectKind: 'object', kind: 'assertion', attribution: 'narrator', text: 'Mara holds the key.', evidence: [{ position: 1, quote: 'Paragraph 1.' }], availableThrough: 1, revision: 2 };
  const future: Claim = { ...early, id: 'late', subject: 'Mara Vale', predicate: 'is revealed as', object: 'the visitor', objectKind: null, text: 'Mara Vale is revealed as the visitor.', evidence: [{ position: 3, quote: 'Paragraph 3.' }], availableThrough: 3 };
  const summary: Summary = { id: 'late-summary', level: 'book', start: 1, end: 3, text: 'The ending.', evidence: [{ position: 3, quote: 'Paragraph 3.' }], availableThrough: 3, revision: 2, origin: 'model' };
  saveAnalysis(book.id, { claims: [early, future], summaries: [summary], analysisThrough: 3, revision: 2 });
  const projection = projectKnowledge(book, 1);
  assert.deepEqual(projection.claims.map(c => c.id), ['early']);
  assert.deepEqual(projection.entities.map(e => [e.name, e.kind]), [['Mara', 'person'], ['key', 'object']]);
  assert.deepEqual(projection.relationships.map(r => r.claimId), ['early']);
  assert.equal(projection.summaries.length, 0);
  assert.equal(projection.analysisThrough, 1);
});

test('unknown entity kinds do not turn arbitrary claim words into named entities', () => {
  const book = { ...fixture(), revision: 0 }; saveBook(book, new Uint8Array([4, 5, 6]));
  const claim: Claim = { id: 'plain', subject: 'Mara', predicate: 'waits beside', object: 'the awning', kind: 'event', attribution: 'narrator', text: 'Mara waits beside the awning.', evidence: [{ position: 1, quote: 'Paragraph 1.' }], availableThrough: 1, revision: 0 };
  saveAnalysis(book.id, { claims: [claim], summaries: [], analysisThrough: 1, revision: 0 });
  assert.deepEqual(projectKnowledge(book, 1).entities, []);
});

test('changing only the unread suffix leaves the earlier knowledge projection unchanged', () => {
  const firstBook = fixture(); const suffixBook = { ...fixture(), id: createBookId(), paragraphs: fixture().paragraphs.map(p => p.position === 3 ? { ...p, text: 'The visitor is revealed as Mara Vale.' } : p) };
  saveBook(firstBook, new Uint8Array([7])); saveBook(suffixBook, new Uint8Array([8]));
  const early: Claim = { id: 'same-prefix-claim', subject: 'Mara', subjectKind: 'person', predicate: 'waits', object: 'beside the pier', objectKind: null, kind: 'event', attribution: 'narrator', text: 'Mara waits beside the pier.', evidence: [{ position: 1, quote: 'Paragraph 1.' }], availableThrough: 1, revision: 2 };
  const late: Claim = { id: 'changed-suffix-only', subject: 'Mara Vale', subjectKind: 'person', predicate: 'is', object: 'the visitor', objectKind: null, kind: 'assertion', attribution: 'narrator', text: 'Mara Vale is the visitor.', evidence: [{ position: 3, quote: 'The visitor is revealed as Mara Vale.' }], availableThrough: 3, revision: 2 };
  saveAnalysis(firstBook.id, { claims: [early], summaries: [], analysisThrough: 3, revision: 2 });
  saveAnalysis(suffixBook.id, { claims: [early, late], summaries: [], analysisThrough: 3, revision: 2 });
  const stripIdentity = (value: ReturnType<typeof projectKnowledge>) => ({ cutoff: value.cutoff, revision: value.revision, analysisThrough: value.analysisThrough, entities: value.entities, relationships: value.relationships, summaries: value.summaries, claims: value.claims });
  assert.deepEqual(stripIdentity(projectKnowledge(firstBook, 1)), stripIdentity(projectKnowledge(suffixBook, 1)));
});
