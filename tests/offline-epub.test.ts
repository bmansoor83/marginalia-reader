import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { cleanCss, EPUB_OFFLINE_CSP, isArchiveReference, sanitizeDocument } from '../src/lib/server/offline-epub-policy';

const isolated = mkdtempSync(path.join(tmpdir(), 'ebook-offline-test-'));
process.env.EBOOK_DATA_DIR = isolated;

test('offline CSS preserves typography and packaged resources in all style forms', () => {
  const publisher = `@import "https://publisher.example/type.css";
    @font-face { font-family: "Book Serif"; src: url('../fonts/book.woff2') format('woff2'); }
    p { font-family: "Book Serif", serif; font-style: italic; margin: calc(1em + 2px); background: url('../images/paper.png'); }
    aside { background: url('https://publisher.example/paper.png'); color: navy; }
    figure { background-image: image-set('https://publisher.example/cover.png' 1x); }`;
  const css = cleanCss(publisher);
  assert.doesNotMatch(css, /publisher\.example|@import|image-set/);
  assert.match(css, /Book Serif/);
  assert.match(css, /\.\.\/fonts\/book\.woff2/);
  assert.match(css, /\.\.\/images\/paper\.png/);
  assert.match(css, /font-style: italic/);
  assert.match(css, /calc\(1em \+ 2px\)/);
  assert.match(cleanCss('font-style: italic; background: url(https://publisher.example/paper.png); color: navy', true), /font-style: italic/);
  assert.doesNotMatch(cleanCss('font-style: italic; background: url(https://publisher.example/paper.png)', true), /background/);
  assert.equal(isArchiveReference('../fonts/book.woff2'), true);
  assert.equal(isArchiveReference('../fonts/book serif.woff2'), true);
  assert.equal(isArchiveReference('#ornament'), true);
  assert.equal(isArchiveReference('//publisher.example/font.woff2'), false);
  assert.equal(isArchiveReference('/api/books'), false);
});

test('policy is parsed before publisher resources and preserves existing reading anchors', () => {
  const doc = sanitizeDocument(`<html xmlns="http://www.w3.org/1999/xhtml"><head>
    <link rel="stylesheet" href="styles/book.css"/><link rel="preconnect" href="https://publisher.example"/>
    <style>p { font-style: italic; background: url(https://publisher.example/paper.png) }</style>
    </head><body><p id="publisher"><span id="p1"/>Book text.</p>
    <img src="images/cover.png"/><img src="https://publisher.example/cover.png"/>
    <svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#ornament)"/></svg></body></html>`);
  assert.equal(doc.documentElement.firstElementChild.localName, 'head');
  assert.equal(doc.querySelector('head').firstElementChild.getAttribute('content'), EPUB_OFFLINE_CSP);
  assert.equal(doc.querySelector('link').getAttribute('href'), 'styles/book.css');
  assert.equal(doc.querySelectorAll('link').length, 1);
  assert.equal(doc.querySelectorAll('img')[0].getAttribute('src'), 'images/cover.png');
  assert.equal(doc.querySelectorAll('img')[1].hasAttribute('src'), false);
  assert.ok(doc.querySelector('#publisher #p1'));
  assert.match(doc.querySelector('style').textContent, /font-style: italic/);
  assert.doesNotMatch(doc.documentElement.outerHTML, /publisher\.example/);
});

test('previously stored EPUB is upgraded once without changing reader data or anchor IDs', async () => {
  const [{ importEpub }, storage, { getOfflineEpub }] = await Promise.all([
    import('../src/lib/server/epub'), import('../src/lib/server/storage'), import('../src/lib/server/offline-epub-cache'),
  ]);
  const original = new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub')));
  const { book, sanitizedEpub } = await importEpub(original);
  const legacy = await JSZip.loadAsync(sanitizedEpub);
  const chapterPath = book.chapters[0].href;
  const chapter = await legacy.file(chapterPath)!.async('string');
  legacy.file(chapterPath, chapter.replace('<head>', '<head><style>p{font-style:italic;background:url(https://publisher.example/paper.png)}</style>'));
  legacy.file('OEBPS/unlisted.css', '@import "https://publisher.example/type.css";p{font-style:italic}');
  const packagePath = 'OEBPS/content.opf';
  const packageText = await legacy.file(packagePath)!.async('string');
  legacy.file(packagePath, packageText.replace('</manifest>', '<item id="publisher-font" href="https://publisher.example/book.woff2" media-type="font/woff2"/><item id="extensionless-style" href="book-style" media-type="text/css"/></manifest>'));
  legacy.file('OEBPS/book-style', 'p{font-style:italic;background:url(https://publisher.example/paper.png)}');
  storage.saveBook(book, await legacy.generateAsync({ type: 'uint8array' }));
  storage.updateReader(book.id, { progress: { position: 4, cutoff: 3 }, preferences: { size: 22 } });
  const before = storage.getBook(book.id);
  const first = await getOfflineEpub(book.id);
  assert.ok(first);
  const zip = await JSZip.loadAsync(first);
  const document = await zip.file(chapterPath)!.async('string');
  assert.doesNotMatch(document, /publisher\.example/);
  assert.match(document, /font-style:italic/);
  assert.match(document, /id="p1"/);
  assert.doesNotMatch(await zip.file('OEBPS/unlisted.css')!.async('string'), /publisher\.example/);
  assert.doesNotMatch(await zip.file('OEBPS/book-style')!.async('string'), /publisher\.example/);
  assert.doesNotMatch(await zip.file(packagePath)!.async('string'), /publisher\.example/);
  assert.deepEqual(storage.getBook(book.id), before);
  const row = storage.libraryDatabase.prepare('SELECT epub_path FROM books WHERE id=?').get(book.id)!;
  const target = path.resolve(isolated, String(row.epub_path));
  const mtime = statSync(target).mtimeMs;
  const second = await getOfflineEpub(book.id);
  assert.deepEqual(second, first);
  assert.equal(statSync(target).mtimeMs, mtime);
  assert.deepEqual(storage.getBook(book.id), before);
});

test('fresh trusted import skips legacy parsing even when reader anchors expand a near-limit chapter', async () => {
  const [{ importEpub }, storage, { getOfflineEpub }, { EPUB_IMPORT_LIMITS }] = await Promise.all([
    import('../src/lib/server/epub'), import('../src/lib/server/storage'), import('../src/lib/server/offline-epub-cache'), import('../src/lib/server/epub-import-budget'),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub')));
  const prefix = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Book chapter</title></head><body>';
  const suffix = '</body></html>';
  let remaining = EPUB_IMPORT_LIMITS.documentBytes - 128 - Buffer.byteLength(prefix + suffix) - 17 * 7;
  const paragraphs = Array.from({ length: 17 }, (_, index) => {
    const length = Math.ceil(remaining / (17 - index));
    remaining -= length;
    return `<p>${'Book text. '.repeat(Math.ceil(length / 11)).slice(0, length)}</p>`;
  }).join('');
  zip.file('OEBPS/chapter1.xhtml', prefix + paragraphs + suffix);
  const { book, sanitizedEpub } = await importEpub(await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
  const sanitized = await JSZip.loadAsync(sanitizedEpub);
  assert.ok(Buffer.byteLength(await sanitized.file('OEBPS/chapter1.xhtml')!.async('string')) > EPUB_IMPORT_LIMITS.documentBytes);
  storage.saveBook(book, sanitizedEpub);
  const provenance = storage.libraryDatabase.prepare('SELECT version,sha256 FROM epub_offline_policy WHERE book_id=?').get(book.id);
  assert.ok(provenance);
  assert.deepEqual(await getOfflineEpub(book.id), sanitizedEpub);
});

test('changed stored bytes invalidate import provenance and undergo migration', async () => {
  const [{ importEpub }, storage, { getOfflineEpub }] = await Promise.all([
    import('../src/lib/server/epub'), import('../src/lib/server/storage'), import('../src/lib/server/offline-epub-cache'),
  ]);
  const { book, sanitizedEpub } = await importEpub(new Uint8Array(readFileSync(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub'))));
  storage.saveBook(book, sanitizedEpub);
  const before = storage.libraryDatabase.prepare('SELECT sha256 FROM epub_offline_policy WHERE book_id=?').get(book.id)!;
  const row = storage.libraryDatabase.prepare('SELECT epub_path FROM books WHERE id=?').get(book.id)!;
  const zip = await JSZip.loadAsync(sanitizedEpub);
  zip.file('OEBPS/book.css', 'p{font-style:italic;background:url(https://publisher.example/paper.png)}');
  writeFileSync(path.resolve(isolated, String(row.epub_path)), await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
  const migrated = await getOfflineEpub(book.id);
  assert.ok(migrated);
  const result = await JSZip.loadAsync(migrated);
  assert.doesNotMatch(await result.file('OEBPS/book.css')!.async('string'), /publisher\.example/);
  assert.notEqual(storage.libraryDatabase.prepare('SELECT sha256 FROM epub_offline_policy WHERE book_id=?').get(book.id)!.sha256, before.sha256);
  // A copied byte array cannot carry the importer's in-process provenance.
  storage.saveBook(book, new Uint8Array(sanitizedEpub));
  assert.equal(storage.libraryDatabase.prepare('SELECT 1 FROM epub_offline_policy WHERE book_id=?').get(book.id), undefined);
});

test.after(async () => {
  const storage = await import('../src/lib/server/storage');
  storage.libraryDatabase.close();
  rmSync(isolated, { recursive: true, force: true });
});
