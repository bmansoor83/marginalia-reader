import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import sanitizeHtml from 'sanitize-html';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BookDetail, Chapter, Paragraph, Scene, BookPage } from '../contracts';
import { DEFAULT_PREFERENCES, DEFAULT_PROGRESS } from '../contracts';
import { recordSanitizedImport } from './epub-provenance';
import { cleanCss, sanitizeDocument } from './offline-epub-policy';
import { sanitizePackageResources } from './offline-epub-package';
import { EPUB_IMPORT_LIMITS, EpubImportBudget, readBoundedArchive, safeArchivePath as safePath } from './epub-import-budget';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', parseTagValue: false, trimValues: true });
type AnyRecord = Record<string, any>;
const arr = <T>(v: T | T[] | undefined): T[] => v === undefined ? [] : Array.isArray(v) ? v : [v];

function textOf(element: any): string { return (element.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }
function isRemote(value: string): boolean { return /^(?:https?:|\/\/|javascript:|data:|file:)/i.test(value.trim()); }
type ImportState = { ordinal: number; paragraphs: Paragraph[]; scenes: Scene[] };
type PreparedXhtml = {
  document: any; chapterTitle: string; ids: Set<string>;
  blocks: { element: any; text: string; html: string; divider: boolean }[];
};

function cleanXhtml(source: string, budget: EpubImportBudget): PreparedXhtml {
  budget.parse(source);
  const document = sanitizeDocument(source);
  const elements = [...document.querySelectorAll('*')];
  if (elements.length > budget.limits.documentNodes) throw new Error('EPUB exceeds document processing limits');
  const ids = new Set<string>(elements.map(el => (el as any).getAttribute('id')).filter(Boolean));
  const title = document.querySelector('h1, h2, title');
  const chapterTitle = title ? textOf(title) : '';
  const body = document.body || document.documentElement;
  const blocks: PreparedXhtml['blocks'] = [];
  const candidates = [...body.querySelectorAll('p, blockquote, li, div')];
  const containsProse = new Set<any>();
  for (const candidate of candidates) {
    for (let parent = candidate.parentElement; parent && !containsProse.has(parent); parent = parent.parentElement) containsProse.add(parent);
  }
  for (const p of candidates) {
    const tag = (p as any).tagName?.toLowerCase();
    if (tag !== 'p' && containsProse.has(p)) continue;
    const text = textOf(p);
    if (!text) continue;
    // Overlapping prose elements also consume the cumulative parser budget.
    const sourceHtml = (p as any).outerHTML;
    budget.parse(sourceHtml);
    let divider = false;
    for (let node = p.previousSibling; node; node = node.previousSibling) {
      if (node.nodeType === 3 && !(node.textContent || '').trim()) continue;
      if (node.nodeType === 1 && ((node as any).tagName?.toLowerCase() === 'hr' || /(?:scene[-_ ]?break|ornament|separator)/i.test((node as any).getAttribute?.('class') || ''))) divider = true;
      break;
    }
    const html = sanitizeHtml(sourceHtml, {
      allowedTags: ['p', 'div', 'li', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'span', 'a', 'ruby', 'rt', 'br', 'abbr', 'cite', 'q', 'blockquote'],
      allowedAttributes: { '*': ['id', 'class', 'lang', 'dir'], a: ['href', 'title', 'id', 'class', 'lang', 'dir'] },
      allowedSchemes: ['http', 'https', 'mailto'], allowProtocolRelative: false,
      transformTags: { a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, ...(attribs.href && isRemote(attribs.href) ? { rel: 'noopener noreferrer' } : {}) } }) },
    });
    blocks.push({ element: p, text, html, divider });
    if (blocks.length > budget.limits.paragraphs) throw new Error('EPUB exceeds paragraph indexing limits');
  }
  return { document, chapterTitle, blocks, ids };
}

function indexXhtml(prepared: PreparedXhtml, spinePath: string, chapterId: string, state: ImportState, budget: EpubImportBudget): void {
  const chapterStart = state.ordinal + 1;
  let sceneStart = chapterStart;
  let sceneIndex = 1;
  let currentScene = `${chapterId}-scene-1`;
  const appendScene = (end: number) => { if (end >= sceneStart) state.scenes.push({ id: currentScene, chapterId, start: sceneStart, end }); };
  for (const block of prepared.blocks) {
    if (block.divider && state.ordinal >= chapterStart) {
      appendScene(state.ordinal);
      currentScene = `${chapterId}-scene-${++sceneIndex}`;
      sceneStart = state.ordinal + 1;
    }
    const ordinal = state.ordinal + 1;
    let id = `p${ordinal}`;
    while (prepared.ids.has(id)) id = `reader-${id}`;
    // Cache prose before adding aliases: repeated spine visits never parse mutations.
    const html = `<span id="${id}"></span>${block.html}`;
    budget.paragraph(block.text, html);
    prepared.ids.add(id);
    if (!block.element.hasAttribute('id')) block.element.setAttribute('id', id);
    else {
      const anchor = prepared.document.createElementNS('http://www.w3.org/1999/xhtml', 'span', {});
      anchor.setAttribute('id', id);
      anchor.setAttribute('aria-hidden', 'true');
      block.element.insertBefore(anchor, block.element.firstChild);
    }
    state.ordinal = ordinal;
    state.paragraphs.push({ id, position: ordinal, chapterId, sceneId: currentScene, href: `${spinePath}#${id}`, text: block.text, html });
  }
  appendScene(state.ordinal);
}

/** Sanitize each archive resource once, including resources omitted from the manifest. */
export async function sanitizeArchiveResources(zip: JSZip, excludePaths: ReadonlySet<string> = new Set(), budget = new EpubImportBudget(), mediaTypes: ReadonlyMap<string, string> = new Map()): Promise<void> {
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || excludePaths.has(entry.name)) continue;
    const href = entry.name;
    const type = (mediaTypes.get(href) || '').toLowerCase();
    if (/javascript|ecmascript/.test(type) || /\.m?js$/i.test(href)) { zip.remove(href); continue; }
    let result: string;
    if (type === 'text/css' || /\.css$/i.test(href)) {
      const source = await entry.async('string');
      budget.parse(source);
      result = cleanCss(source);
    } else if (/xhtml|html/.test(type) || /\.(?:xhtml|html?|svg)$/i.test(href) || type === 'image/svg+xml') {
      const source = await entry.async('string');
      budget.parse(source);
      const document = sanitizeDocument(source);
      if (document.querySelectorAll('*').length > budget.limits.documentNodes) throw new Error('EPUB exceeds document processing limits');
      result = `<?xml version="1.0" encoding="utf-8"?>\n${document.documentElement?.outerHTML || ''}`;
    } else continue;
    budget.output(result);
    zip.file(href, result, { createFolders: false });
  }
}

export async function importEpub(input: Uint8Array, opts: { isSample?: boolean; titleOverride?: string } = {}): Promise<{ book: BookDetail; sanitizedEpub: Uint8Array }> {
  const zip = await readBoundedArchive(input);
  const budget = new EpubImportBudget();
  if (zip.file('META-INF/encryption.xml')) throw new Error('Encrypted or DRM-protected EPUBs are not supported');
  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) throw new Error('EPUB is missing its container document');
  const containerText = await containerEntry.async('string');
  budget.parse(containerText);
  const container = xml.parse(containerText) as AnyRecord;
  const rootfile = arr<AnyRecord>(container.container?.rootfiles?.rootfile)[0];
  if (!rootfile?.['@_full-path']) throw new Error('EPUB package document is missing');
  const opfPath = safePath(rootfile['@_full-path']);
  const opfEntry = zip.file(opfPath);
  if (!opfEntry) throw new Error('EPUB package document is missing');
  const opfText = await opfEntry.async('string');
  budget.parse(opfText);
  const opf = xml.parse(opfText) as AnyRecord;
  const pkg = opf.package;
  const manifestItems = arr<AnyRecord>(pkg?.manifest?.item);
  const manifest = new Map(manifestItems.map(item => [item['@_id'], item]));
  const spineItems = arr<AnyRecord>(pkg?.spine?.itemref);
  if (!spineItems.length) throw new Error('EPUB has no readable spine');
  if (spineItems.length > EPUB_IMPORT_LIMITS.spineVisits) throw new Error('EPUB exceeds spine processing limits');
  const base = path.posix.dirname(opfPath);
  const state: ImportState = { ordinal: 0, paragraphs: [], scenes: [] };
  const chapters: Chapter[] = [];
  const preparedChapters = new Map<string, PreparedXhtml>();
  const mediaTypes = new Map<string, string>();
  const resources = new Map<string, string>();
  for (const item of manifestItems) {
    const href = item['@_href'];
    if (!href) continue;
    if (isRemote(href)) { resources.set(item['@_id'], ''); continue; }
    const resolved = safePath(href, base);
    resources.set(item['@_id'], resolved);
    mediaTypes.set(resolved, item['@_media-type'] || '');
  }
  for (const ref of spineItems) {
    const item = manifest.get(ref['@_idref']);
    const href = resources.get(ref['@_idref']);
    if (!item || !href || !/xhtml|html/i.test(item['@_media-type'] || '')) continue;
    const entry = zip.file(href);
    if (!entry) continue;
    const chapterId = `chapter-${chapters.length + 1}`;
    const start = state.ordinal + 1;
    let result = preparedChapters.get(href);
    if (!result) {
      result = cleanXhtml(await entry.async('string'), budget);
      preparedChapters.set(href, result);
    }
    indexXhtml(result, href, chapterId, state, budget);
    if (state.ordinal >= start) {
      const title = result.chapterTitle || `Chapter ${chapters.length + 1}`;
      chapters.push({ id: chapterId, title, href, start, end: state.ordinal });
    }
  }
  if (!state.paragraphs.length) throw new Error('EPUB contains no readable paragraphs');
  // If the archive omits structural scene markers, each chapter already has one scene.
  const chapterById = new Map(chapters.map(chapter => [chapter.id, chapter]));
  for (const paragraph of state.paragraphs) if (!chapterById.has(paragraph.chapterId)) throw new Error('Invalid spine mapping');
  for (const [href, prepared] of preparedChapters) {
    const serialized = `<?xml version="1.0" encoding="utf-8"?>\n${prepared.document.documentElement?.outerHTML || ''}`;
    budget.output(serialized);
    zip.file(href, serialized, { createFolders: false });
  }
  await sanitizeArchiveResources(zip, new Set(preparedChapters.keys()), budget, mediaTypes);
  // Package policy handles script and remote declarations without losing unrelated properties.
  await sanitizePackageResources(zip, budget);
  const metadata = pkg?.metadata || {};
  const title = opts.titleOverride || String(metadata['dc:title']?.['#text'] || metadata['dc:title'] || 'Untitled book').trim();
  const creator = metadata['dc:creator'];
  const author = String(creator?.['#text'] || creator || 'Unknown author').trim();
  const edition = createHash('sha256').update(input).digest('hex').slice(0, 20);
  const bookId = randomUUID();
  const pages: BookPage[] = [];
  for (let start = 1, n = 1; start <= state.ordinal; start += 12, n++) pages.push({ id: `page-${n}`, label: String(n), start, end: Math.min(state.ordinal, start + 11) });
  const book: BookDetail = {
    id: bookId, title, author, paragraphCount: state.ordinal, chapterCount: chapters.length, createdAt: new Date().toISOString(),
    analysisThrough: 0, revision: 0, isSample: Boolean(opts.isSample), chapters, scenes: state.scenes, paragraphs: state.paragraphs,
    pages, progress: { ...DEFAULT_PROGRESS }, preferences: { ...DEFAULT_PREFERENCES },
    epubUrl: `/api/books/${bookId}/content`,
  };
  // Include edition fingerprint in private metadata for later edition-aware locator work.
  (book as BookDetail & { editionFingerprint?: string }).editionFingerprint = edition;
  const sanitizedEpub = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  recordSanitizedImport(sanitizedEpub);
  return { book, sanitizedEpub };
}
