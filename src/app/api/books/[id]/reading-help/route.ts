import { HelpError, helpRequest, readingHelp } from '@/lib/server/reading-help';

export const runtime = 'nodejs';
export async function POST(request: Request, {params}: {params: Promise<{id:string}>}) {
  const parsed = helpRequest.safeParse(await request.json().catch(() => null));
  const reply = (data:unknown, status = 200) => Response.json(data, {status, headers:{'cache-control':'private, no-store'}});
  if (!parsed.success) return reply({error:'Invalid reading help request.'}, 400);
  const {id} = await params;
  try { return reply(await readingHelp(id, parsed.data, request.signal)); }
  catch (error) {
    return error instanceof HelpError ? reply({error:error.message}, error.status) :
      reply({error:'An explanation is unavailable right now. Please try again.'}, 503);
  }
}
