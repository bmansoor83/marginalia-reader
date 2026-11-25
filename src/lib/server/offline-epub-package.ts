import type JSZip from 'jszip';
import path from 'node:path';
import { DOMParser } from 'linkedom';
import { EpubImportBudget, safeArchivePath } from './epub-import-budget';
import { isArchiveReference } from './offline-epub-policy';

/** Package metadata is read by EPUB.js before an iframe policy can protect it. */
export async function sanitizePackageResources(zip: JSZip, budget: EpubImportBudget): Promise<Map<string, string>> {
  const packagePaths = new Set(Object.keys(zip.files).filter(name => /\.opf$/i.test(name)));
  const containerEntry = zip.file('META-INF/container.xml');
  if (containerEntry) {
    const source = await containerEntry.async('string');
    budget.parse(source);
    const container = new DOMParser().parseFromString(source, 'text/xml');
    for (const element of [...container.querySelectorAll('*')]) {
      const fullPath = element.getAttribute('full-path');
      if (fullPath) packagePaths.add(safeArchivePath(fullPath));
    }
  }
  const mediaTypes = new Map<string, string>();
  const navigationPaths = new Set(Object.keys(zip.files).filter(name => /\.(?:ncx|smil)$/i.test(name)));
  for (const name of packagePaths) {
    const entry = zip.file(name);
    if (!entry) continue;
    const source = await entry.async('string');
    budget.parse(source);
    const document = new DOMParser().parseFromString(source, 'text/xml');
    if (document.querySelectorAll('*').length > budget.limits.documentNodes) throw new Error('EPUB exceeds document processing limits');
    const base = path.posix.dirname(name);
    for (const element of [...document.querySelectorAll('*')]) {
      const tag = (element.localName || element.tagName).toLowerCase().split(':').pop() || '';
      if (['script', 'bindings', 'handler'].includes(tag)) { element.remove(); continue; }
      const href = element.getAttribute('href');
      if (href !== null) {
        let resolved = '';
        try { if (isArchiveReference(href)) resolved = safeArchivePath(href, base); } catch { /* Drop invalid resource declarations. */ }
        if (!resolved) { element.remove(); continue; }
        if (tag === 'item') {
          const type = element.getAttribute('media-type') || '';
          if (/javascript|ecmascript/i.test(type)) { element.remove(); continue; }
          mediaTypes.set(resolved, type);
          if (/dtbncx|smil/i.test(type)) navigationPaths.add(resolved);
        }
      }
      for (const attribute of [...element.attributes]) {
        const attr = attribute.name.toLowerCase();
        if (attr === 'xml:base' || attr.startsWith('on') || attr === 'media-overlay') element.removeAttribute(attribute.name);
        else if (attr === 'properties') element.setAttribute(attribute.name, attribute.value.split(/\s+/).filter((token: string) => token !== 'scripted' && token !== 'remote-resources').join(' '));
      }
    }
    const serialized = `<?xml version="1.0" encoding="utf-8"?>\n${document.documentElement?.outerHTML || ''}`;
    budget.output(serialized);
    zip.file(name, serialized, { createFolders: false });
  }
  for (const name of navigationPaths) {
    const entry = zip.file(name);
    if (!entry) continue;
    const source = await entry.async('string');
    budget.parse(source);
    const document = new DOMParser().parseFromString(source, 'text/xml');
    const elements = [...document.querySelectorAll('*')];
    if (elements.length > budget.limits.documentNodes) throw new Error('EPUB exceeds document processing limits');
    for (const element of elements) {
      for (const attribute of [...element.attributes]) {
        const attr = attribute.name.toLowerCase();
        if (attr === 'xml:base' || attr.startsWith('on')) element.removeAttribute(attribute.name);
        else if (['src', 'href', 'xlink:href'].includes(attr)) {
          try {
            if (!isArchiveReference(attribute.value)) throw new Error('External resource');
            safeArchivePath(attribute.value, path.posix.dirname(name));
          } catch { element.removeAttribute(attribute.name); }
        }
      }
    }
    const serialized = `<?xml version="1.0" encoding="utf-8"?>\n${document.documentElement?.outerHTML || ''}`;
    budget.output(serialized);
    zip.file(name, serialized, { createFolders: false });
  }
  return mediaTypes;
}
