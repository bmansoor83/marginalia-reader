import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from 'linkedom';

const isolated = mkdtempSync(path.join(tmpdir(), 'ebook-import-test-'));
process.env.EBOOK_DATA_DIR = isolated;
const modules = Promise.all([
  import('../src/lib/server/epub'), import('../src/lib/server/sample'), import('../src/lib/server/storage'),
]);

test('sample import creates stable ordered paragraphs and sanitized XHTML anchors', async () => {
  const [{ importEpub }, { createSampleEpub, sampleParagraphs, sampleClaims, sampleSummaries }] = await modules;
  const source = new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub')));
  const { book, sanitizedEpub } = await importEpub(source, { isSample: true });
  assert.equal(book.paragraphCount, 16);
  assert.equal(book.chapterCount, 3);
  assert.deepEqual(book.paragraphs.map(p => p.text), sampleParagraphs);
  assert.equal(book.paragraphs[5].chapterId, 'chapter-2');
  assert.equal(book.scenes.length, 3);
  assert.equal(book.scenes[0].start, 1);
  assert.equal(book.scenes[0].end, 5);
  assert.equal(book.pages.length, 2);
  assert.equal(book.paragraphs[0].href, 'OEBPS/chapter1.xhtml#p1');
  const zip = await JSZip.loadAsync(sanitizedEpub);
  const chapter = await zip.file('OEBPS/chapter1.xhtml')!.async('string');
  const doc = new DOMParser().parseFromString(chapter, 'text/xml');
  assert.equal(doc.querySelector('p#p1')?.textContent, sampleParagraphs[0]);
  assert.match(chapter, /Content-Security-Policy/);
  assert.equal(book.pages[1].start, 13);
  assert.equal(sampleClaims.every(claim => claim.evidence.every(e => sampleParagraphs[e.position - 1].includes(e.quote))), true);
  assert.equal(sampleSummaries.every(summary => summary.evidence.every(e => summary.start <= e.position && e.position <= summary.end)), true);
  for (let position = 1; position <= 16; position++) {
    const sceneStart = position <= 5 ? 1 : position <= 11 ? 6 : 12;
    for (const [level, start] of [['paragraph', position], ['scene', sceneStart], ['chapter', sceneStart], ['book', 1]] as const) {
      assert.ok(sampleSummaries.some(summary => summary.level === level && summary.start === start && summary.end === position && summary.availableThrough === position));
    }
  }
});

test('unsafe archive names and DRM encryption metadata are rejected', async () => {
  const [{ importEpub }, { createSampleEpub }] = await modules;
  const traversal = new JSZip();
  traversal.file('../outside.txt', 'nope');
  const traversalBytes = await traversal.generateAsync({ type: 'uint8array' });
  await assert.rejects(() => importEpub(traversalBytes), /Unsafe EPUB path|escapes archive|container/);

  const source = await createSampleEpub();
  const drm = await JSZip.loadAsync(source);
  drm.file('META-INF/encryption.xml', '<encryption/>');
  await assert.rejects(async () => importEpub(await drm.generateAsync({ type: 'uint8array' })), /Encrypted or DRM-protected/);
});

test('import removes scripts, active attributes and remote references while keeping publisher anchors', async () => {
  const [{ importEpub }, { sampleParagraphs }] = await modules;
  const source = new JSZip();
  source.file('mimetype', 'application/epub+zip');
  const fixture = await JSZip.loadAsync(new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub'))));
  for (const [name, file] of Object.entries(fixture.files)) if (!file.dir) source.file(name, await file.async('uint8array'));
  const chapterPath = 'OEBPS/chapter1.xhtml';
  const xhtml = await source.file(chapterPath)!.async('string');
  source.file(chapterPath, xhtml.replace('<p>', '<p id="publisher-anchor" onclick="alert(1)"><img src="https://example.invalid/remote.png" srcset="https://example.invalid/large.png 2x"/><a href="https://example.invalid/">').replace('</p>', '</a></p>\n<script>throw new Error(1)</script><iframe src="https://example.invalid/"></iframe>'));
  const { book, sanitizedEpub } = await importEpub(await source.generateAsync({ type: 'uint8array' }));
  assert.equal(book.paragraphs[0].text, sampleParagraphs[0]);
  const zip = await JSZip.loadAsync(sanitizedEpub);
  const clean = await zip.file(chapterPath)!.async('string');
  const doc = new DOMParser().parseFromString(clean, 'text/xml');
  assert.equal(doc.querySelector('p#publisher-anchor')?.textContent?.includes(sampleParagraphs[0]), true);
  assert.ok(doc.querySelector('#p1'));
  assert.equal(Boolean(doc.querySelector('script, iframe, [onclick], [srcset]')), false);
  assert.equal(doc.querySelector('img')?.hasAttribute('src'), false);
  assert.equal(doc.querySelector('parsererror'), null);
  assert.match(clean, /Content-Security-Policy/);
  assert.doesNotMatch(clean, /example\.invalid/);
});

test('rejects archives with excessive compression ratios before extraction', async () => {
  const [{ importEpub }] = await modules;
  const source = await JSZip.loadAsync(new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub'))));
  source.file('OEBPS/large.txt', 'A'.repeat(2 * 1024 * 1024));
  await assert.rejects(async () => importEpub(await source.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } })), /safe extraction limits/);
});

test('captures reflowable prose blocks that use div instead of p', async () => {
  const [{ importEpub }] = await modules;
  const zip = await JSZip.loadAsync(new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub'))));
  const chapterPath = 'OEBPS/chapter1.xhtml';
  const xhtml = await zip.file(chapterPath)!.async('string');
  zip.file(chapterPath, xhtml.replace(`<p>${(await modules)[1].sampleParagraphs[0]}</p>`, `<div>${(await modules)[1].sampleParagraphs[0]}</div>`));
  const { book, sanitizedEpub } = await importEpub(await zip.generateAsync({ type: 'uint8array' }));
  assert.equal(book.paragraphs.length, 16);
  assert.match(book.paragraphs[0].html, /div/);
  const output = await JSZip.loadAsync(sanitizedEpub);
  const xhtmlOutput = await output.file(chapterPath)!.async('string');
  const doc = new DOMParser().parseFromString(xhtmlOutput, 'text/xml');
  assert.equal(doc.querySelector('div#p1')?.textContent, book.paragraphs[0].text);
});

test.after(async () => { const [,, storage] = await modules; storage.libraryDatabase.close(); rmSync(isolated, { recursive: true, force: true }); });
