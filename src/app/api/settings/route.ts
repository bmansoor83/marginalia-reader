import { providerStatus } from '@/lib/server/provider';

export const runtime = 'nodejs';
export async function GET() {
  return Response.json({ ...providerStatus(), sampleAvailable: true });
}
