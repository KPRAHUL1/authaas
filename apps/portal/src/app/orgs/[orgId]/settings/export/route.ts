import { NextResponse } from 'next/server';
import { apiDownload } from '@/lib/api';
import { passThroughDownload } from '@/lib/download';

/** Streams the organization's JSON export from the API to the browser, unbuffered. */
export async function GET(_req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) return new NextResponse('Not found', { status: 404 });
  return passThroughDownload(
    await apiDownload(`/v1/organizations/${orgId}/export`),
    `/orgs/${orgId}/settings`,
  );
}
