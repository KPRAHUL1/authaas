import type { LoginTransaction } from '@authaas/sdk-node';
import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { safeReturnTo } from '@/lib/return-to';
import { authClient } from '@/lib/auth';
import { env } from '@/lib/env';
import { loginStore, sessionStore } from '@/lib/session';

export async function GET(req: NextRequest) {
  const transaction = await loginStore.get<LoginTransaction & { returnTo?: string }>();
  await loginStore.clear();
  if (!transaction) redirect('/');

  // Rebuild from the public origin: behind a load balancer req.url carries the internal host.
  const callbackUrl = new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`, env.origin);
  let session;
  try {
    const tokens = await (await authClient()).finishLogin(callbackUrl, transaction);
    // The portal's access token is audience-bound to the management API (not UserInfo).
    const me = await fetch(`${env.apiUrl}/v1/me`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      cache: 'no-store',
    }).then((r) => (r.ok ? (r.json() as Promise<{ displayName: string | null }>) : null));
    session = {
      accessToken: tokens.accessToken,
      idToken: tokens.idToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt ?? Math.floor(Date.now() / 1000) + 300,
      name: me?.displayName ?? undefined,
    };
  } catch {
    return new Response('Sign-in failed. Please try again from the start.', { status: 400 });
  }
  await sessionStore.set(session);
  redirect(safeReturnTo(transaction.returnTo));
}
