import { NextResponse } from 'next/server';
import { authClient } from '@/lib/auth';
import { env } from '@/lib/env';
import { sessionStore } from '@/lib/session';

/** POST only, so a cross-site link cannot sign the user out. */
export async function POST() {
  const session = await sessionStore.get();
  await sessionStore.clear();
  const target = session
    ? (await authClient()).logoutUrl(session.idToken, `${env.origin}/`)
    : `${env.origin}/`;
  return NextResponse.redirect(target, 303);
}
