import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { refreshSession } from '@/lib/auth';
import { safeReturnTo } from '@/lib/return-to';
import { sessionStore } from '@/lib/session';

/** Rotates an expired portal access token using its refresh token without re-authenticating. */
export async function GET(req: NextRequest) {
  const returnTo = safeReturnTo(req.nextUrl.searchParams.get('returnTo'));
  const session = await sessionStore.get();
  if (!session?.refreshToken) {
    await sessionStore.clear();
    redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  try {
    await refreshSession(session);
  } catch {
    await sessionStore.clear();
    redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  redirect(returnTo);
}
