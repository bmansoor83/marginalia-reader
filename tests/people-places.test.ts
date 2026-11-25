import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BookDetail, PeoplePlaceFact, Summary } from '../src/lib/contracts';

const dir = mkdtempSync(path.join(tmpdir(), 'ebook-people-test-'));
process.env.EBOOK_DATA_DIR = dir;
let storage: typeof import('../src/lib/server/storage');
let getContext: typeof import('../src/lib/server/knowledge').getContext;
before(async () => {
  storage = await import('../src/lib/server/storage');
  ({ getContext } = await import('../src/lib/server/knowledge'));
});
after(() => { storage?.libraryDatabase.close(); rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const source = ['A visitor waited.', 'She entered the workshop.', 'The visitor said, “Call me Mara.”', 'She left the workshop.', 'She held a silver key.', '“Mara Vale, also called Captain Vale,” she said.'];
  const book: BookDetail = { id: storage.createBookId(), title: 'Synthetic identities', author: 'Test', paragraphCount: source.length, chapterCount: 1, createdAt: new Date().toISOString(), analysisThrough: source.length, revision: 2, isSample: false,
    chapters: [{ id: 'c', title: 'One', href: 'one', start: 1, end: source.length }], scenes: [], pages: [],
    paragraphs: source.map((text, i) => ({ id: `p${i + 1}`, position: i + 1, chapterId: 'c', sceneId: 's', href: 'one', text, html: `<p>${text}</p>` })),
    progress: { position: 4, cutoff: 3, zoom: 'text' }, preferences: { font: 'serif', size: 20, theme: 'paper', margins: true, context: false, layered: true, animate: true }, epubUrl: '/synthetic' };
  const fact = (entityId: string, kind: PeoplePlaceFact['kind'], name: string, role: PeoplePlaceFact['role'], availableThrough: number, text: string): PeoplePlaceFact => ({ entityId, kind, name, role, availableThrough, text, evidence: [{ position: availableThrough, quote: source[availableThrough - 1] }] });
  const entries = [
    fact('e01', 'person', 'The visitor', 'introduction', 1, 'A visitor waits.'),
    fact('e02', 'place', 'Monastery workshop', 'introduction', 2, 'The visitor enters a workshop.'),
    fact('e02', 'place', 'Monastery workshop', 'scene-location', 2, 'The scene is in the workshop.'),
    fact('e01', 'person', 'Mara', 'alias', 3, 'The visitor asks to be called Mara.'),
    fact('e02', 'place', 'Monastery workshop', 'scene-exit', 4, 'The visitor leaves the workshop.'),
    fact('e03', 'object', 'silver key', 'introduction', 5, 'A silver key is held.'),
    fact('e01', 'person', 'Mara Vale', 'alias', 6, 'The visitor gives her full name.'),
    fact('e01', 'person', 'Captain Vale', 'alias', 6, 'The visitor gives another name.'),
  ];
  storage.saveBook(book, new Uint8Array([1]));
  // Deliberately unsafe metadata in old analysis must not contaminate curated cards or graph.
  storage.saveAnalysis(book.id, { claims: [{ id: 'unsafe', subject: 'Mara Vale', subjectKind: 'person', predicate: 'is', object: 'she', objectKind: 'object', kind: 'assertion', attribution: 'narrator', text: 'The visitor is Mara Vale.', evidence: [{ position: 1, quote: source[0] }], availableThrough: 1, revision: 2 }], summaries: [], analysisThrough: 6, revision: 2 });
  return { book, entries };
}

test('curated prefix exposes exact introduction and alias boundaries, stable identities and rewind', () => {
  const { book, entries } = fixture();
  assert.equal(getContext(book.id, 0)?.peoplePlaces, undefined);
  storage.savePeoplePlaces(book.id, 2, entries);
  assert.deepEqual(getContext(book.id, 0)?.peoplePlaces, { cards: [] });
  const early = getContext(book.id, 1)!;
  assert.deepEqual(early.peoplePlaces?.cards.map(c => [c.id, c.name, c.aliases]), [['e01', 'The visitor', []]]);
  assert.equal(JSON.stringify(early).includes('Mara'), false);
  assert.deepEqual(early.entities.map(e => [e.id, e.name, e.kind]), [['e01', 'The visitor', 'person']]);
  assert.deepEqual(early.relationships, []);
  assert.deepEqual(getContext(book.id, 2)?.peoplePlaces?.cards.find(c => c.id === 'e01')?.aliases, []);
  assert.equal(getContext(book.id, 3)?.peoplePlaces?.cards.find(c => c.id === 'e01')?.name, 'Mara');
  assert.deepEqual(getContext(book.id, 6)?.peoplePlaces?.cards.find(c => c.id === 'e01')?.aliases, ['The visitor', 'Mara', 'Mara Vale']);
  assert.equal(getContext(book.id, 6)?.peoplePlaces?.cards.find(c => c.id === 'e01')?.name, 'Captain Vale');
  assert.deepEqual(getContext(book.id, 1), early);
  assert.equal(getContext(book.id, 4)?.peoplePlaces?.cards.find(c => c.id === 'e02')?.facts.at(-1)?.role, 'scene-exit');
  assert.equal(getContext(book.id, 4)?.entities.some(e => e.kind === 'object'), false);
  assert.equal(getContext(book.id, 5)?.entities.find(e => e.kind === 'object')?.name, 'silver key');
  assert.equal('peoplePlaces' in storage.getBook(book.id)!, false);
});

test('unread suffix edits cannot affect earlier cards, names, claims or graph', () => {
  const { book, entries } = fixture();
  storage.savePeoplePlaces(book.id, 2, entries);
  const early = getContext(book.id, 2);
  storage.savePeoplePlaces(book.id, 2, entries.slice(0, 3));
  assert.deepEqual(getContext(book.id, 2), early);
});

test('a form of address appears at its disclosure without replacing the established name', () => {
  const { book, entries } = fixture();
  const alternate = { ...entries[3], role: 'alternate-name' as const };
  storage.savePeoplePlaces(book.id, 2, [entries[0], alternate]);
  const card = (cutoff: number) => getContext(book.id, cutoff)!.peoplePlaces!.cards[0];
  assert.deepEqual(card(2).aliases, []);
  assert.equal(card(3).name, 'The visitor');
  assert.deepEqual(card(3).aliases, ['Mara']);
  assert.deepEqual(card(2).aliases, []);
  assert.throws(() => storage.savePeoplePlaces(book.id, 2, [entries[0], { ...alternate, name: 'Unspoken title' }]));
});

test('atomic replacement validates source, known names and edition and preserves all other state', () => {
  const { book, entries } = fixture();
  const summary: Summary = { id: 'sum', level: 'chapter', start: 1, end: 6, text: 'A visitor waited.', evidence: [{ position: 1, quote: 'A visitor waited.' }], availableThrough: 6, revision: 2, origin: 'model' };
  const analysis = { ...storage.getAnalysis(book.id), summaries: [summary] };
  storage.saveAnalysis(book.id, analysis);
  storage.saveChapterReview(book.id, 2, { chapterId: 'c', start: 1, end: 6, baseText: summary.text, findings: [{ id: 'f', version: 'draft', kind: 'detail', issue: 'One detail.', assessment: 'Supported.', reviewedText: summary.text, evidence: summary.evidence, decision: 'pending' }] });
  storage.decideChapterFinding(book.id, 2, 6, 'c', 'f', 'accepted');
  const originalBook = storage.getBook(book.id);
  storage.savePeoplePlaces(book.id, 2, entries);
  const invalid = [
    [{ ...entries[0], evidence: [{ position: 1, quote: 'invented' }] }],
    [{ ...entries[0], availableThrough: 0 }],
    [{ ...entries[0], evidence: [{ position: 2, quote: 'She entered the workshop.' }] }],
    [entries[0], { ...entries[3], name: 'Future identity' }],
    [entries[0], { ...entries[3], kind: 'object' as const }],
    [entries[3]],
    [entries[0], { ...entries[0], role: 'detail' as const, name: 'Mara Vale' }],
    [entries[0], { ...entries[0], role: 'scene-location' as const }],
  ];
  for (const value of invalid) {
    assert.throws(() => storage.savePeoplePlaces(book.id, 2, value));
    assert.deepEqual(storage.getPeoplePlaces(book.id, 2), entries);
  }
  assert.throws(() => storage.savePeoplePlaces(book.id, 1, entries));
  storage.savePeoplePlaces(book.id, 2, []);
  assert.deepEqual(getContext(book.id, 6)?.peoplePlaces, { cards: [] });
  assert.deepEqual(storage.getBook(book.id), originalBook);
  assert.deepEqual(storage.getAnalysis(book.id), analysis);
  assert.equal(storage.getChapterReviews(book.id, 2, 6)[0].findings[0].decision, 'accepted');
  assert.equal(storage.getPeoplePlaces(book.id, 1), undefined);
  storage.deleteBook(book.id);
  assert.equal(storage.getPeoplePlaces(book.id, 2), undefined);
});

test('publishing a partial trial installs both aids without moving the bookmark; invalid replacements roll back', () => {
  const { book, entries } = fixture();
  const facts=entries.slice(0,2);
  const from=facts[0], to=facts[1];
  const edge={fromId:from.entityId,toId:to.entityId,label:'enters',text:'The visitor enters the workshop.',evidence:to.evidence,availableThrough:to.availableThrough};
  storage.installReviewedStoryAids(book.id,book.revision,1,2,facts,[edge]);
  assert.deepEqual(storage.getBook(book.id),{...book,storyAidsRange:{start:1,end:2,revision:book.revision}});
  const before=getContext(book.id,2);
  assert.equal(before?.storyGraph?.edges.length,1);
  assert.throws(()=>storage.installReviewedStoryAids(book.id,book.revision,1,3,[from],[edge]),/endpoint/);
  assert.deepEqual(getContext(book.id,2),before);
  assert.deepEqual(storage.getBook(book.id)?.storyAidsRange,{start:1,end:2,revision:book.revision});
});
