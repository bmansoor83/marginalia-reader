import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { EPUB_IMPORT_LIMITS, EpubImportBudget, readBoundedArchive } from '../src/lib/server/epub-import-budget';

const isolated = mkdtempSync(path.join(tmpdir(), 'ebook-import-budget-'));
process.env.EBOOK_DATA_DIR = isolated;
const importer = () => import('../src/lib/server/epub');

async function smallBook(visits = 1): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf', `<package><metadata><dc:title>Small book</dc:title></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine>${'<itemref idref="chapter"/>'.repeat(visits)}</spine></package>`);
  zip.file('chapter.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A chapter</title></head><body><p id="publisher">First paragraph.</p><hr/><p>Second paragraph.</p></body></html>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('bounded extraction accepts ordinary STORE and DEFLATE content', async () => {
  for (const compression of ['STORE', 'DEFLATE'] as const) {
    const zip = new JSZip();
    zip.file('folder/note.txt', 'A short ordinary note.', { createFolders: false });
    zip.file('folder/empty.txt', '', { createFolders: false });
    const checked = await readBoundedArchive(await zip.generateAsync({ type: 'uint8array', compression }));
    assert.equal(await checked.file('folder/note.txt')!.async('string'), 'A short ordinary note.');
    assert.equal((await checked.file('folder/empty.txt')!.async('uint8array')).byteLength, 0);
    assert.deepEqual(Object.keys(checked.files).sort(), ['folder/empty.txt', 'folder/note.txt']);
  }
});

test('actual inflation is capped independently of declared entry size', async () => {
  // A tiny synthetic decoded-entry descriptor exercises the guard without a large archive.
  const zip = new JSZip();
  zip.file('note.txt', 'placeholder');
  const content = Buffer.from('A short ordinary note that exceeds a sixteen byte test budget.');
  const compressed = deflateRawSync(content);
  Object.assign(zip.file('note.txt')!, { _data: { compressedContent: compressed, compressedSize: compressed.length, uncompressedSize: 1, compression: { magic: '\x08\x00' } } });
  const load = mock.method(JSZip, 'loadAsync', async () => zip);
  try {
    await assert.rejects(readBoundedArchive(new Uint8Array(4), { ...EPUB_IMPORT_LIMITS, entryBytes: 16 }), /safe extraction limits/);
  } finally { load.mock.restore(); }
});

test('cumulative extraction budgets count all archive assets', async () => {
  const zip = new JSZip();
  zip.file('first.txt', 'a'.repeat(400));
  zip.file('second.txt', 'b'.repeat(400));
  const input = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  assert.ok(input.byteLength < 700);
  await assert.rejects(readBoundedArchive(input, { ...EPUB_IMPORT_LIMITS, archiveBytes: 700 }), /safe extraction limits/);
});

test('parser, paragraph and output budgets reject before retaining excess work', () => {
  const parse = new EpubImportBudget({ ...EPUB_IMPORT_LIMITS, documentBytes: 8, parsedBytes: 12 });
  parse.parse('12345678');
  assert.throws(() => parse.parse('12345'), /document processing limits/);
  const paragraphs = new EpubImportBudget({ ...EPUB_IMPORT_LIMITS, paragraphs: 1 });
  paragraphs.paragraph('First', '<p>First</p>');
  assert.throws(() => paragraphs.paragraph('Second', '<p>Second</p>'), /paragraph indexing limits/);
  const index = new EpubImportBudget({ ...EPUB_IMPORT_LIMITS, indexBytes: 8 });
  assert.throws(() => index.paragraph('1234', '<p>1234</p>'), /paragraph indexing limits/);
  const paragraphSize = new EpubImportBudget({ ...EPUB_IMPORT_LIMITS, paragraphBytes: 4 });
  assert.throws(() => paragraphSize.paragraph('12345', '<p>12345</p>'), /paragraph indexing limits/);
  const output = new EpubImportBudget({ ...EPUB_IMPORT_LIMITS, outputBytes: 8 });
  output.output('12345678');
  assert.throws(() => output.output('9'), /sanitized output limits/);
});

test('repeated spine visits retain order, scenes and distinct resolvable anchors', async () => {
  const { importEpub } = await importer();
  const { DOMParser } = await import('linkedom');
  const { book, sanitizedEpub } = await importEpub(await smallBook(3));
  assert.equal(book.chapterCount, 3);
  assert.deepEqual(book.paragraphs.map(p => p.text), ['First paragraph.', 'Second paragraph.', 'First paragraph.', 'Second paragraph.', 'First paragraph.', 'Second paragraph.']);
  assert.deepEqual(book.chapters.map(c => [c.start, c.end]), [[1, 2], [3, 4], [5, 6]]);
  assert.equal(book.scenes.length, 6);
  assert.equal(new Set(book.paragraphs.map(p => p.id)).size, 6);
  const zip = await JSZip.loadAsync(sanitizedEpub);
  const doc = new DOMParser().parseFromString(await zip.file('chapter.xhtml')!.async('string'), 'text/xml');
  assert.equal(doc.querySelectorAll('#publisher').length, 1);
  for (const paragraph of book.paragraphs) {
    assert.ok(doc.getElementById(paragraph.id), paragraph.href);
    assert.equal(doc.querySelectorAll(`#${paragraph.id}`).length, 1);
  }
});

test('spine visit limit rejects even an otherwise small book', async () => {
  const { importEpub } = await importer();
  await assert.rejects(importEpub(await smallBook(EPUB_IMPORT_LIMITS.spineVisits + 1)), /spine processing limits/);
});

test('reader anchors avoid publisher IDs including the reader prefix', async () => {
  const { importEpub } = await importer();
  const { DOMParser } = await import('linkedom');
  const source = await JSZip.loadAsync(await smallBook());
  const xhtml = await source.file('chapter.xhtml')!.async('string');
  source.file('chapter.xhtml', xhtml.replace('<body>', '<body><span id="p1"></span><span id="reader-p1"></span>'));
  const { book, sanitizedEpub } = await importEpub(await source.generateAsync({ type: 'uint8array' }));
  assert.equal(book.paragraphs[0].id, 'reader-reader-p1');
  const zip = await JSZip.loadAsync(sanitizedEpub);
  const doc = new DOMParser().parseFromString(await zip.file('chapter.xhtml')!.async('string'), 'text/xml');
  for (const id of ['p1', 'reader-p1', 'reader-reader-p1', 'publisher']) assert.equal(doc.querySelectorAll(`#${id}`).length, 1);
});

test.after(async () => { const { libraryDatabase } = await import('../src/lib/server/storage'); libraryDatabase.close(); rmSync(isolated, { recursive: true, force: true }); });
