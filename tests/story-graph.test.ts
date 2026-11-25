import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BookDetail, ConnectionEvent, PeoplePlaceFact, Summary } from '../src/lib/contracts';

const dir = mkdtempSync(path.join(tmpdir(), 'ebook-story-graph-'));
process.env.EBOOK_DATA_DIR = dir;
let storage: typeof import('../src/lib/server/storage');
let knowledge: typeof import('../src/lib/server/knowledge');
before(async () => { storage = await import('../src/lib/server/storage'); knowledge = await import('../src/lib/server/knowledge'); });
after(() => { storage?.libraryDatabase.close(); rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const source = ['A visitor and Ivo meet.', 'Ivo guides the visitor to a tower.', 'The visitor names herself Mara.', 'Mara guides Ivo away.', 'Ivo distrusts Mara.', 'A guard waits alone.'];
  const book: BookDetail = { id: storage.createBookId(), title: 'Synthetic graph', author: 'Test', paragraphCount: 6, chapterCount: 1, createdAt: '2026-01-01T00:00:00Z', revision: 2, analysisThrough: 6, isSample: false,
    chapters: [{ id: 'c', title: 'One', href: 'one', start: 1, end: 6 }], scenes: [], pages: [],
    paragraphs: source.map((text, i) => ({ id: `p${i+1}`, position: i+1, chapterId: 'c', sceneId: 's', href: 'one', text, html: `<p>${text}</p>` })),
    progress: { position: 3, cutoff: 2, zoom: 'paragraph' }, preferences: { font: 'serif', size: 20, theme: 'paper', margins: true, context: true, layered: true, animate: true }, epubUrl: '/synthetic' };
  const fact = (entityId: string, name: string, position: number, role: PeoplePlaceFact['role'] = 'introduction', kind: PeoplePlaceFact['kind'] = 'person'): PeoplePlaceFact => ({ entityId, name, role, kind, text: source[position-1], availableThrough: position, evidence: [{ position, quote: source[position-1] }] });
  const facts = [fact('e1', 'The visitor', 1), fact('e2', 'Ivo', 1), fact('e3', 'Tower', 2, 'introduction', 'place'), fact('e1', 'Mara', 3, 'alias'), fact('e4', 'Guard', 6)];
  const event = (fromId: string, toId: string, position: number, label: string): ConnectionEvent => ({ fromId, toId, label, text: source[position-1], availableThrough: position, evidence: [{ position, quote: source[position-1] }] });
  const events = [event('e1', 'e2', 1, 'Meets'), event('e2', 'e3', 2, 'Guides to'), event('e1', 'e2', 4, 'Guides'), event('e2', 'e1', 5, 'Distrusts')];
  storage.saveBook(book, new Uint8Array([1]));
  const summary: Summary = { id: 'recap', level: 'chapter', start: 1, end: 6, text: 'A visitor meets Ivo.', evidence: [{ position: 1, quote: source[0] }], availableThrough: 6, revision: 2, origin: 'model' };
  storage.saveAnalysis(book.id, { claims: [], summaries: [summary], analysisThrough: 6, revision: 2 });
  storage.saveChapterReview(book.id, 2, { chapterId: 'c', start: 1, end: 6, baseText: summary.text, findings: [{ id: 'f', version: 'draft', kind: 'false-alarm', issue: 'Did they meet?', assessment: 'Yes.', reviewedText: summary.text, evidence: summary.evidence, decision: 'accepted' }] });
  return { book, facts, events, event };
}

test('optional graph reveals exact boundaries, pair histories, current names and connected nodes only', () => {
  const { book, facts, events } = fixture();
  assert.equal('storyGraph' in knowledge.getContext(book.id, 1)!, false);
  storage.savePeoplePlaces(book.id, 2, facts);
  assert.equal('storyGraph' in knowledge.getContext(book.id, 1)!, false);
  storage.saveConnections(book.id, 2, events);
  assert.deepEqual(knowledge.getContext(book.id, 0)?.storyGraph, { nodes: [], edges: [] });
  const early = knowledge.getContext(book.id, 1)!.storyGraph!;
  assert.deepEqual(early.nodes.map(n => n.name), ['The visitor', 'Ivo']);
  assert.equal(JSON.stringify(early).includes('Mara'), false);
  assert.equal(JSON.stringify(early).includes('Distrusts'), false);
  assert.equal(JSON.stringify(early).includes('Tower'), false);
  assert.equal(knowledge.getContext(book.id, 2)?.storyGraph?.nodes.length, 3);
  assert.equal(knowledge.getContext(book.id, 3)?.storyGraph?.nodes.find(n => n.id === 'e1')?.name, 'Mara');
  const late = knowledge.getContext(book.id, 6)!.storyGraph!;
  assert.equal(late.nodes.some(n => n.id === 'e4'), false);
  const pair = late.edges.find(e => e.a === 'e1' && e.b === 'e2')!;
  assert.equal(pair.id, early.edges[0].id);
  assert.deepEqual(pair.history.map(e => [e.fromId, e.toId, e.label]), [['e1','e2','Meets'], ['e1','e2','Guides'], ['e2','e1','Distrusts']]);
  assert.deepEqual(knowledge.getContext(book.id, 1)?.storyGraph, early);
  assert.deepEqual(knowledge.projectStoryGraph(events, knowledge.projectPeoplePlaces(facts, 6).cards, 1), early);
});

test('suffix replacement and reordered seed preserve the earlier graph and canonical pair identity', () => {
  const { book, facts, events, event } = fixture();
  storage.savePeoplePlaces(book.id, 2, facts);
  storage.saveConnections(book.id, 2, [...events].reverse());
  assert.deepEqual(storage.getConnections(book.id, 2), events);
  const early = knowledge.getContext(book.id, 2)?.storyGraph;
  storage.saveConnections(book.id, 2, [...events.slice(0,2), event('e2','e1',5,'Warns')]);
  assert.deepEqual(knowledge.getContext(book.id, 2)?.storyGraph, early);
  const tie = [event('e1','e2',4,'Trusts'), event('e2','e1',4,'Warns')];
  storage.saveConnections(book.id, 2, tie);
  const pair = knowledge.getContext(book.id, 4)?.storyGraph?.edges[0];
  assert.equal(pair?.id, early?.edges[0].id);
  assert.deepEqual(pair?.history.map(e=>e.label), ['Trusts','Warns']);
});

test('validation and replacement are atomic and preserve raw books, reviews, analysis and reader state', () => {
  const { book, facts, events } = fixture();
  assert.throws(() => storage.saveConnections(book.id, 2, events));
  storage.savePeoplePlaces(book.id, 2, facts);
  storage.saveConnections(book.id, 2, events);
  const savedBook = storage.getBook(book.id), savedAnalysis = storage.getAnalysis(book.id), savedReviews = storage.getChapterReviews(book.id, 2, 6);
  const invalid = [
    [{...events[0],fromId:'missing'}], [{...events[0],toId:'e1'}], [{...events[0],toId:'e3'}],
    [{...events[0],availableThrough:7}], [{...events[0],availableThrough:0}],
    [{...events[0],label:' '}], [{...events[0],text:''}], [{...events[0],evidence:[]}],
    [{...events[0],evidence:[{position:1,quote:'invented'}]}],
    [{...events[0],evidence:[{position:2,quote:book.paragraphs[1].text}]}], [events[0],events[0]],
  ];
  for (const input of invalid) {
    assert.throws(() => storage.saveConnections(book.id, 2, input));
    assert.deepEqual(storage.getConnections(book.id, 2), events);
  }
  assert.throws(() => storage.saveConnections(book.id, 1, events));
  assert.throws(() => storage.saveConnections('missing-book', 2, []));
  assert.throws(() => storage.savePeoplePlaces(book.id, 2, facts.filter(f=>f.entityId!=='e2')));
  assert.deepEqual(storage.getPeoplePlaces(book.id, 2), facts);
  assert.equal('storyGraph' in savedBook!, false);
  assert.equal('connections' in savedBook!, false);
  assert.equal('storyGraph' in storage.listBooks().find(b=>b.id===book.id)!, false);
  storage.saveConnections(book.id, 2, []);
  assert.deepEqual(storage.getConnections(book.id, 2), []);
  assert.deepEqual(knowledge.getContext(book.id, 6)?.storyGraph, {nodes:[],edges:[]});
  assert.deepEqual(storage.getBook(book.id), savedBook);
  assert.deepEqual(storage.getAnalysis(book.id), savedAnalysis);
  assert.deepEqual(storage.getChapterReviews(book.id, 2, 6), savedReviews);
  assert.equal(storage.getConnections(book.id, 1), undefined);
  storage.deleteBook(book.id);
  assert.equal(storage.getConnections(book.id, 2), undefined);
});
