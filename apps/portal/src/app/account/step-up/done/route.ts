import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { api, ApiError } from '@/lib/api';
import { safeReturnTo } from '@/lib/return-to';
import { stepUpStore } from '@/lib/session';

/**
 * The auth domain sends the browser here after a successful passkey check. The code counts
 * only when redeemed with this browser's own portal session (the one that asked for the
 * check), so a check link relayed to someone else unlocks nothing.
 */
export async function GET(req: NextRequest) {
  const pending = await stepUpStore.get();
  await stepUpStore.clear();
  try {
    await api('/v1/me/step-up/redeem', {
      method: 'POST',
      body: { code: req.nextUrl.searchParams.get('code') ?? '' },
    });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    redirect('/account?step_up=failed');
  }
  redirect(safeReturnTo(pending?.returnTo ?? '/account'));
}
