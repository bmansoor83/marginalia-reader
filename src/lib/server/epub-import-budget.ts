import JSZip from 'jszip';
import { inflateRaw } from 'node:zlib';
import path from 'node:path';

export const EPUB_IMPORT_LIMITS = Object.freeze({
  entries: 5000, archiveBytes: 100 * 1024 * 1024, entryBytes: 20 * 1024 * 1024, ratio: 200,
  spineVisits: 2000, documentBytes: 4 * 1024 * 1024, parsedBytes: 64 * 1024 * 1024,
  paragraphs: 100_000, paragraphBytes: 256 * 1024, indexBytes: 64 * 1024 * 1024,
  outputBytes: 64 * 1024 * 1024, documentNodes: 100_000,
});
export type EpubImportLimits = { [K in keyof typeof EPUB_IMPORT_LIMITS]: number };
type Limits = EpubImportLimits;
const extractionError = () => new Error('EPUB archive exceeds safe extraction limits');

export function safeArchivePath(raw: string, base = ''): string {
  const decoded = decodeURIComponent(raw.split('#')[0].split('?')[0]);
  if (!decoded || decoded.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(decoded) || decoded.includes('\\') || decoded.includes('\0')) throw new Error('Unsafe EPUB path');
  const joined = path.posix.normalize(path.posix.join(base, decoded));
  if (joined === '..' || joined.startsWith('../')) throw new Error('EPUB path escapes archive');
  return joined.replace(/^\.\//, '');
}

/** Inflate each entry once, with zlib enforcing the remaining byte budget while inflating.
 * JSZip's declared sizes are useful for early rejection, but never authorize allocation.
 * Replacing compressed entries also makes later ZIP generation use only verified bytes.
 */
export async function readBoundedArchive(input: Uint8Array, limits: Limits = EPUB_IMPORT_LIMITS): Promise<JSZip> {
  if (input.byteLength < 4 || input.byteLength > limits.archiveBytes) throw new Error('EPUB file size is outside the supported range');
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(input, { checkCRC32: false, createFolders: false }); }
  catch { throw new Error('Invalid or encrypted EPUB archive'); }
  const entries = Object.values(zip.files);
  if (entries.length > limits.entries) throw new Error('EPUB contains too many entries');
  let total = 0;
  for (const entry of entries) {
    safeArchivePath((entry as typeof entry & { unsafeOriginalName?: string }).unsafeOriginalName || entry.name);
    safeArchivePath(entry.name);
    if (entry.dir) continue;
    // JSZip normalizes zero-length entries to a promised empty string, including
    // otherwise valid empty publisher stylesheets and auxiliary files.
    const rawData = await (entry as typeof entry & { _data?: unknown })._data;
    if (rawData === '') {
      zip.file(entry.name, new Uint8Array(0), { createFolders: false });
      continue;
    }
    // Pinned JSZip exposes the central-directory compressed slice here. Fail closed if
    // that representation changes, rather than falling back to unbounded .async().
    const data = rawData as {
      compressedContent: Uint8Array; uncompressedSize: number; compressedSize: number; compression: { magic: string };
    } | undefined;
    if (!data || !(data.compressedContent instanceof Uint8Array) || !Number.isSafeInteger(data.uncompressedSize) || data.uncompressedSize < 0) throw new Error('Unsupported EPUB archive entry');
    const remaining = Math.min(limits.entryBytes, limits.archiveBytes - total);
    if (data.uncompressedSize > remaining || (data.uncompressedSize > 1024 * 1024 && data.uncompressedSize / Math.max(1, data.compressedSize) > limits.ratio)) throw extractionError();
    let bytes: Uint8Array;
    if (data.compression.magic === '\x00\x00') {
      if (data.compressedContent.byteLength > remaining) throw extractionError();
      bytes = data.compressedContent;
    } else if (data.compression.magic === '\x08\x00') {
      try {
        bytes = await new Promise<Buffer>((resolve, reject) => inflateRaw(data.compressedContent, { maxOutputLength: Math.max(1, remaining) }, (error, output) => error ? reject(error) : resolve(output)));
      } catch { throw extractionError(); }
    } else throw new Error('Unsupported EPUB compression method');
    if (bytes.byteLength > remaining || bytes.byteLength !== data.uncompressedSize) throw extractionError();
    total += bytes.byteLength;
    zip.file(entry.name, bytes, { createFolders: false, date: entry.date, comment: entry.comment, unixPermissions: entry.unixPermissions, dosPermissions: entry.dosPermissions });
  }
  return zip;
}

/** Independent ceilings for parser work, duplicated reading order, and retained output. */
export class EpubImportBudget {
  private parsed = 0;
  private indexed = 0;
  private serialized = 0;
  private paragraphs = 0;
  constructor(readonly limits: Limits = EPUB_IMPORT_LIMITS) {}
  parse(source: string): void {
    const bytes = Buffer.byteLength(source);
    if (bytes > this.limits.documentBytes || this.parsed + bytes > this.limits.parsedBytes) throw new Error('EPUB exceeds document processing limits');
    this.parsed += bytes;
  }
  paragraph(text: string, html: string): void {
    const textBytes = Buffer.byteLength(text);
    const bytes = textBytes + Buffer.byteLength(html);
    if (textBytes > this.limits.paragraphBytes || this.paragraphs >= this.limits.paragraphs || this.indexed + bytes > this.limits.indexBytes) throw new Error('EPUB exceeds paragraph indexing limits');
    this.paragraphs++;
    this.indexed += bytes;
  }
  output(source: string): void {
    const bytes = Buffer.byteLength(source);
    if (this.serialized + bytes > this.limits.outputBytes) throw new Error('EPUB exceeds sanitized output limits');
    this.serialized += bytes;
  }
}
