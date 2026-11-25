import { NextResponse } from 'next/server';
import { listBooks, saveBook } from '@/lib/server/storage';
import { importEpub } from '@/lib/server/epub';

export async function GET() { return NextResponse.json({ books: listBooks() }); }

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Upload an EPUB in the file field.' }, { status: 400 });
    if (file.size > 100 * 1024 * 1024) return NextResponse.json({ error: 'EPUB file exceeds the 100 MB limit.' }, { status: 413 });
    const { book, sanitizedEpub } = await importEpub(new Uint8Array(await file.arrayBuffer()));
    saveBook(book, sanitizedEpub);
    return NextResponse.json({ book }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to import this EPUB.' }, { status: 422 });
  }
}
