import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const isolated = mkdtempSync(path.join(tmpdir(), 'ebook-hierarchy-test-'));
process.env.EBOOK_DATA_DIR = isolated;
const fixturePath = path.join(process.cwd(), 'fixtures', 'map-of-quiet-tides.epub');
const modules = Promise.all([
  import('../src/lib/server/epub'),
  import('../src/lib/server/hierarchy-sample'),
  import('../src/lib/server/storage'),
]);

test('hierarchy EPUB imports as four chapters, twelve scenes, and forty-eight immutable paragraphs', async () => {
  const [{ importEpub }, sample] = await modules;
  const source = new Uint8Array(readFileSync(fixturePath));
  const { book, sanitizedEpub } = await importEpub(source, { isSample: true });
  assert.equal(book.title, sample.HIERARCHY_SAMPLE_TITLE);
  assert.equal(book.paragraphCount, 48);
  assert.equal(book.chapterCount, 4);
  assert.equal(book.chapters.length, 4);
  assert.equal(book.scenes.length, 12);
  assert.deepEqual(book.paragraphs.map(paragraph => paragraph.text), sample.hierarchySampleFixture.paragraphs);
  for (let chapterIndex = 0; chapterIndex < 4; chapterIndex++) {
    const chapter = book.chapters[chapterIndex];
    assert.equal(chapter.start, chapterIndex * 12 + 1);
    assert.equal(chapter.end, chapterIndex * 12 + 12);
    const scenes = book.scenes.filter(scene => scene.chapterId === chapter.id);
    assert.equal(scenes.length, 3);
    for (let sceneIndex = 0; sceneIndex < 3; sceneIndex++) {
      assert.equal(scenes[sceneIndex].start, chapter.start + sceneIndex * 4);
      assert.equal(scenes[sceneIndex].end, chapter.start + sceneIndex * 4 + 3);
    }
  }
  assert.equal(book.pages.length, 4);
  assert.deepEqual(book.pages.map(page => [page.start, page.end]), [[1, 12], [13, 24], [25, 36], [37, 48]]);

  const summaries = sample.hierarchySampleFixture.summaries;
  assert.equal(summaries.length, 48 * 4);
  const prepared = (level: 'paragraph' | 'scene' | 'chapter' | 'book', start: number, end: number) => summaries.find(item => item.level === level && item.start === start && item.end === end)!.text;
  assert.match(prepared('scene', 1, 4), /archive.*Lantern Lane.*clock shop/i);
  assert.match(prepared('scene', 5, 8), /Orin.*corridor.*key.*nine paces/i);
  assert.match(prepared('chapter', 1, 12), /traces.*clock shop.*Sami.*fountain hatch.*Bell Room/i);
  assert.match(prepared('chapter', 13, 24), /tide tables.*brass scale.*gate positions/i);
  assert.match(prepared('book', 1, 48), /Nadiya follows.*tide-linked channel.*council.*blocked drain/i);
  assert.match(prepared('book', 1, 4), /Lantern Lane/);
  assert.doesNotMatch(prepared('book', 1, 4), /Orin|Sami|council|gate positions/i);
  assert.match(prepared('book', 1, 23), /gate positions/);
  assert.doesNotMatch(prepared('book', 1, 23), /three gates/);
  assert.match(prepared('paragraph', 18, 18), /clean circle.*instrument was moved/i);
  for (const summary of summaries) {
    assert.ok(summary.start >= 1 && summary.start <= summary.end && summary.end <= 48);
    assert.equal(summary.availableThrough, summary.end);
    assert.equal(summary.revision, 0);
    assert.equal(summary.origin, 'sample');
    assert.ok(summary.evidence.length > 0);
    for (const evidence of summary.evidence) {
      assert.ok(evidence.position >= summary.start && evidence.position <= summary.end);
      assert.ok(sample.hierarchySampleFixture.paragraphs[evidence.position - 1].includes(evidence.quote));
    }
    if (summary.level === 'scene') assert.equal(Math.floor((summary.start - 1) / 4), Math.floor((summary.end - 1) / 4));
    if (summary.level === 'chapter') assert.equal(Math.floor((summary.start - 1) / 12), Math.floor((summary.end - 1) / 12));
  }

  const zip = await (await import('jszip')).default.loadAsync(sanitizedEpub);
  for (let chapter = 1; chapter <= 4; chapter++) {
    const xhtml = await zip.file(`OEBPS/chapter${chapter}.xhtml`)!.async('string');
    assert.equal((xhtml.match(/class="scene-break"/g) || []).length, 2);
  }
});

test('hierarchy sample installer is idempotent and preserves existing progress in isolated storage', async () => {
  const [, sample, storage] = await modules;
  const source = new Uint8Array(readFileSync(fixturePath));
  const first = await sample.installHierarchySample(source);
  assert.equal(first.created, true);
  assert.equal(first.analysisUpdated, true);
  const book = storage.getBook(first.bookId)!;
  assert.equal(book.isSample, true);
  assert.equal(book.progress.position, 1);
  assert.equal(book.progress.cutoff, 48);
  assert.equal(book.progress.zoom, 'book');
  assert.equal(storage.getAnalysis(first.bookId).summaries.length, sample.hierarchySampleFixture.summaries.length);

  storage.updateReader(first.bookId, { progress: { position: 35, cutoff: 18, zoom: 'chapter' } });
  const again = await sample.installHierarchySample(source);
  assert.deepEqual(again, { bookId: first.bookId, created: false, analysisUpdated: false });
  assert.deepEqual(storage.getBook(first.bookId)!.progress, { position: 35, cutoff: 18, zoom: 'chapter' });
  const changed = structuredClone(storage.getBook(first.bookId)!);
  changed.paragraphs[0].text += ' Changed edition.';
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(isolated, 'library.sqlite'));
  db.prepare('UPDATE books SET detail=? WHERE id=?').run(JSON.stringify(changed), first.bookId);
  db.close();
  await assert.rejects(() => sample.installHierarchySample(source), /changed source text or revision/);
});

after(async () => { const [,, storage] = await modules; storage.libraryDatabase.close(); rmSync(isolated, { recursive: true, force: true }); });
