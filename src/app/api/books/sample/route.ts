import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { importEpub } from '@/lib/server/epub';
import { SAMPLE_TITLE } from '@/lib/server/sample';
import { getBook, listBooks, saveBook } from '@/lib/server/storage';

export async function POST() {
  const existing = listBooks().find(book => book.isSample && book.title === SAMPLE_TITLE);
  if (existing) return NextResponse.json({ book: getBook(existing.id) });
  try {
    const bytes = new Uint8Array(await readFile(path.join(process.cwd(), 'fixtures', 'the-last-ferry.epub')));
    const { book, sanitizedEpub } = await importEpub(bytes, { isSample: true, titleOverride: SAMPLE_TITLE });
    saveBook(book, sanitizedEpub);
    const persisted = listBooks().find(candidate => candidate.isSample && candidate.title === SAMPLE_TITLE);
    return NextResponse.json({ book: persisted ? getBook(persisted.id) : book }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to load sample book.' }, { status: 500 });
  }
}
