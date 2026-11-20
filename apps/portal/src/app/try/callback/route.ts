import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { api, ApiError, type TrySignInResult } from '@/lib/api';
import { tryResultStore, tryStore, type TryOutcome } from '@/lib/session';

const MISMATCH =
  'This response does not belong to the sign-in this browser started (state mismatch). Start again.';

/**
 * "Try sign-in" callback (ADR 0007). Only a response carrying the state this browser stored
 * goes on to the API, together with the PKCE verifier from the same encrypted cookie. The API
 * returns the claims the app would receive; no token reaches the portal.
 */
export async function GET(req: NextRequest) {
  const pending = await tryStore.get();
  await tryStore.clear();
  if (!pending) redirect('/');

  const q = req.nextUrl.searchParams;
  let outcome: TryOutcome;
  if (q.get('state') !== pending.state) {
    outcome = { appId: pending.appId, error: MISMATCH };
  } else if (q.get('error')) {
    outcome = {
      appId: pending.appId,
      error:
        q.get('error') === 'access_denied'
          ? 'Sign-in was cancelled or access was denied on the consent screen.'
          : `Authora returned ${q.get('error')}: ${q.get('error_description') ?? ''}`.slice(0, 300),
    };
  } else {
    try {
      const result = await api<TrySignInResult>(
        `/v1/organizations/${pending.orgId}/applications/${pending.appId}/try-sign-in`,
        { method: 'POST', body: { code: q.get('code') ?? '', codeVerifier: pending.codeVerifier } },
      );
      outcome = { appId: pending.appId, ...result };
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      outcome = { appId: pending.appId, error: err.message };
    }
  }
  await tryResultStore.set(outcome);
  redirect(`/orgs/${pending.orgId}/apps/${pending.appId}/try`);
}
