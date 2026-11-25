import { NextResponse } from 'next/server';
import { updateReader } from '@/lib/server/storage';
import type { ReaderPreferences, ReaderProgress } from '@/lib/contracts';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const body = await request.json() as { progress?: Partial<ReaderProgress>; advanceOnly?: boolean; preferences?: Partial<ReaderPreferences> };
    const saved = updateReader(id, { progress: body.progress, advanceOnly: body.advanceOnly===true, preferences: body.preferences });
    return saved ? NextResponse.json(saved) : NextResponse.json({error:'Book not found.'},{status:404});
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid reader update.' }, { status: 400 });
  }
}
