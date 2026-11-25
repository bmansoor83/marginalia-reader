import { NextResponse } from 'next/server';
import { deleteBook, getBook } from '@/lib/server/storage';

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const book = getBook(id);
  return book ? NextResponse.json({ book }) : NextResponse.json({ error: 'Book not found.' }, { status: 404 });
}
export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!getBook(id)) return NextResponse.json({ error: 'Book not found.' }, { status: 404 });
  deleteBook(id);
  return NextResponse.json({ ok: true });
}
