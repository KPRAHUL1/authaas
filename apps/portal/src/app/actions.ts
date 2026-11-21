'use server';

import {
  addDomainSchema,
  createApplicationSchema,
  createOrganizationSchema,
  ErrorCodes,
  updateApplicationSchema,
} from '@authaas/shared';
import { createAuthClient } from '@authaas/sdk-node';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, ApiError, getOrg, type Application } from '@/lib/api';
import { env, tryCallbackUrl } from '@/lib/env';
import { safeReturnTo } from '@/lib/return-to';
import { sessionStore, stepUpStore, tryStore } from '@/lib/session';

export interface ActionState {
  error?: string;
  /** Shown exactly once after creating an app or rotating its secret. */
  secret?: string;
  clientId?: string;
  ok?: boolean;
  /** Recovery codes, shown exactly once after generating them. */
  codes?: string[];
  appId?: string;
  redirectUri?: string;
  /** Messages shown under the form field they belong to. */
  fieldErrors?: FieldErrors;
  /** What was typed, returned with errors: React resets a form to its defaults after an action. */
  values?: Record<string, string>;
}

export type FieldErrors = Partial<Record<'name' | 'redirectUri' | 'identifier' | 'domain', string>>;

const lines = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

const failure = (err: unknown): ActionState => ({
  error: err instanceof ApiError ? err.message : 'Something went wrong',
});

export async function createOrganization(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = { name: String(formData.get('name') ?? '') };
  const parsed = createOrganizationSchema.safeParse(values);
  if (!parsed.success)
    return { values, fieldErrors: { name: 'Enter a name of 2 to 100 characters.' } };
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/organizations', {
      method: 'POST',
      body: parsed.data,
    }));
  } catch (err) {
    return { ...failure(err), values };
  }
  revalidatePath('/', 'layout');
  redirect(`/onboarding?org=${id}&step=type`);
}

const httpOrigin = (uri: string) => {
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' || url.protocol === 'https:' ? [url.origin] : [];
  } catch {
    return [];
  }
};

/**
 * Onboarding step 3: one redirect URL. A single-page app also gets that URL's origin as its
 * allowed CORS origin, which the browser needs to call the token endpoint.
 */
export async function registerApplication(
  orgId: string,
  type: 'WEB' | 'SPA' | 'NATIVE',
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const redirectUri = String(formData.get('redirectUri') ?? '').trim();
  const values = {
    name: String(formData.get('name') ?? ''),
    redirectUri,
    environment: String(formData.get('environment') ?? ''),
  };
  const parsed = createApplicationSchema.safeParse({
    name: values.name,
    type,
    environment: values.environment || undefined,
    redirectUris: redirectUri ? [redirectUri] : [],
    allowedOrigins: type === 'SPA' ? httpOrigin(redirectUri) : [],
  });
  if (!parsed.success) {
    const fieldErrors: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === 'name') fieldErrors.name = 'Enter a name of 2 to 100 characters.';
      else if (issue.path[0] === 'redirectUris')
        fieldErrors.redirectUri = redirectUri
          ? 'Enter a full URL such as http://localhost:8080/callback, with no # or *.'
          : 'Enter the URL Authora sends users back to after sign-in.';
      else return { values, error: 'Choose an environment and try again.' };
    }
    return { values, fieldErrors };
  }
  try {
    const app = await api<Application & { clientSecret: string | null }>(
      `/v1/organizations/${orgId}/applications`,
      { method: 'POST', body: parsed.data },
    );
    revalidatePath(`/orgs/${orgId}`, 'layout');
    return {
      ok: true,
      appId: app.id,
      clientId: app.clientId,
      redirectUri: app.redirectUris[0],
      secret: app.clientSecret ?? undefined,
    };
  } catch (err) {
    // The API's own checks beyond the schema are the redirect URI policy.
    if (err instanceof ApiError && err.code === ErrorCodes.VALIDATION_FAILED)
      return { values, fieldErrors: { redirectUri: err.message } };
    return { ...failure(err), values };
  }
}

/** Onboarding step 3 for an API: a name and the identifier its access tokens carry as `aud`. */
export async function registerApi(
  orgId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = {
    name: String(formData.get('name') ?? ''),
    identifier: String(formData.get('identifier') ?? '').trim(),
    environment: String(formData.get('environment') ?? ''),
  };
  const parsed = createApplicationSchema.safeParse({
    name: values.name,
    type: 'API',
    environment: values.environment || undefined,
    identifier: values.identifier,
  });
  if (!parsed.success) {
    const fieldErrors: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === 'name') fieldErrors.name = 'Enter a name of 2 to 100 characters.';
      else if (issue.path[0] === 'identifier')
        fieldErrors.identifier =
          'Enter an https URL such as https://api.example.com, or a urn:, with no ?, # or *.';
      else return { values, error: 'Choose an environment and try again.' };
    }
    return { values, fieldErrors };
  }
  let id: string;
  try {
    ({ id } = await api<Application>(`/v1/organizations/${orgId}/applications`, {
      method: 'POST',
      body: parsed.data,
    }));
  } catch (err) {
    // Beyond the schema, the API checks reserved, http, unverified-domain, other-namespace and
    // already-registered identifiers.
    if (
      err instanceof ApiError &&
      (err.code === ErrorCodes.VALIDATION_FAILED || err.code === ErrorCodes.CONFLICT)
    )
      return { values, fieldErrors: { identifier: err.message } };
    return { ...failure(err), values };
  }
  revalidatePath(`/orgs/${orgId}`, 'layout');
  redirect(`/onboarding?org=${orgId}&step=done&app=${id}`);
}

// ─── Domains (ADR 0009) ──────────────────────────────────────────────────────

/** Adding a domain needs step-up; the API answers with the TXT record to publish. */
export async function addDomain(
  orgId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = { domain: String(formData.get('domain') ?? '').trim() };
  const parsed = addDomainSchema.safeParse(values);
  if (!parsed.success)
    return {
      values,
      fieldErrors: {
        domain: 'Enter a domain name such as example.com, without https:// or a path.',
      },
    };
  try {
    await api(`/v1/organizations/${orgId}/domains`, { method: 'POST', body: parsed.data });
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.code === ErrorCodes.VALIDATION_FAILED || err.code === ErrorCodes.CONFLICT)
    )
      return { values, fieldErrors: { domain: err.message } };
    return { ...failure(err), values };
  }
  revalidatePath(`/orgs/${orgId}/domains`);
  return { ok: true };
}

export async function verifyDomain(orgId: string, id: string): Promise<ActionState> {
  try {
    await api(`/v1/organizations/${orgId}/domains/${id}/verify`, { method: 'POST' });
  } catch (err) {
    return failure(err);
  }
  revalidatePath(`/orgs/${orgId}/domains`);
  return { ok: true };
}

export async function removeDomain(orgId: string, id: string): Promise<ActionState> {
  try {
    await api(`/v1/organizations/${orgId}/domains/${id}`, { method: 'DELETE' });
  } catch (err) {
    return failure(err);
  }
  revalidatePath(`/orgs/${orgId}/domains`);
  return { ok: true };
}

/** Hides the setup checklist on an organization's overview, for this browser. */
export async function dismissChecklist(orgId: string) {
  if (!/^[\w-]{1,64}$/.test(orgId)) return;
  (await cookies()).set(`checklist_${orgId}`, 'hidden', {
    httpOnly: true,
    secure: env.origin.startsWith('https:'),
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath(`/orgs/${orgId}`);
}

export async function updateApplication(
  orgId: string,
  appId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // An API's form has only the name.
  const list = (key: string) => (formData.has(key) ? lines(formData.get(key)) : undefined);
  const parsed = updateApplicationSchema.safeParse({
    name: formData.get('name'),
    redirectUris: list('redirectUris'),
    postLogoutRedirectUris: list('postLogoutRedirectUris'),
    allowedOrigins: list('allowedOrigins'),
  });
  if (!parsed.success)
    return {
      error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  try {
    await api(`/v1/organizations/${orgId}/applications/${appId}`, {
      method: 'PATCH',
      body: parsed.data,
    });
    revalidatePath(`/orgs/${orgId}/apps/${appId}`);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function rotateSecret(orgId: string, appId: string): Promise<ActionState> {
  try {
    const app = await api<{ clientSecret: string }>(
      `/v1/organizations/${orgId}/applications/${appId}/rotate-secret`,
      {
        method: 'POST',
      },
    );
    return { secret: app.clientSecret };
  } catch (err) {
    return failure(err);
  }
}

/**
 * "Try sign-in" (ADR 0007), switched on per app: adds or removes the portal's test callback in
 * the app's redirect URIs through the normal, step-up-protected settings change.
 */
export async function setTrySignIn(
  orgId: string,
  appId: string,
  enabled: boolean,
): Promise<ActionState> {
  const path = `/v1/organizations/${orgId}/applications/${appId}`;
  try {
    const app = await api<Application>(path);
    const others = app.redirectUris.filter((u) => u !== tryCallbackUrl());
    await api(path, {
      method: 'PATCH',
      body: { redirectUris: enabled ? [...others, tryCallbackUrl()] : others },
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath(`/orgs/${orgId}/apps/${appId}`);
  return { ok: true };
}

/**
 * Starts the app's real hosted sign-in with Authorization Code + PKCE, sent to the portal's
 * test callback. The verifier stays in this browser's encrypted cookie; the API redeems the
 * code for claims only, for admins of the app's organization.
 */
export async function startTrySignIn(orgId: string, appId: string) {
  const [org, app] = await Promise.all([
    getOrg(orgId),
    api<Application>(`/v1/organizations/${orgId}/applications/${appId}`),
  ]);
  const page = `/orgs/${orgId}/apps/${appId}`;
  if (org.role === 'MEMBER' || app.type === 'API' || !app.redirectUris.includes(tryCallbackUrl()))
    redirect(`${page}?tab=settings`);
  const client = await createAuthClient({
    issuer: env.issuer,
    clientId: app.clientId,
    redirectUri: tryCallbackUrl(),
    scope: 'openid profile email',
  });
  const { url, transaction } = await client.startLogin();
  await tryStore.set({
    orgId,
    appId,
    codeVerifier: transaction.codeVerifier,
    state: transaction.state,
  });
  redirect(url);
}

export async function deleteApplication(orgId: string, appId: string) {
  await api(`/v1/organizations/${orgId}/applications/${appId}`, { method: 'DELETE' });
  redirect(`/orgs/${orgId}/apps`);
}

/**
 * Step-up and adding a passkey need WebAuthn on the auth domain: the API creates a short-lived
 * ceremony for this session and the browser goes there, then comes back with a one-time code
 * (/account/step-up/done) and on to `returnTo`. The verify page shows this browser's IP and
 * user agent, so the API is told what the portal sees (the closest proxy's X-Forwarded-For).
 */
export async function startStepUp(purpose: 'verify' | 'add_passkey', returnTo: string) {
  const h = await headers();
  const { url } = await api<{ url: string }>('/v1/me/step-up', {
    method: 'POST',
    body: {
      purpose,
      context: {
        ip: h.get('x-forwarded-for')?.split(',').at(-1)?.trim().slice(0, 64) || undefined,
        userAgent: h.get('user-agent')?.slice(0, 512) || undefined,
      },
    },
  });
  await stepUpStore.set(safeReturnTo(returnTo));
  redirect(url);
}

export async function renamePasskey(
  id: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await api(`/v1/me/passkeys/${id}`, {
      method: 'PATCH',
      body: { label: String(formData.get('label') ?? '') },
    });
    revalidatePath('/account');
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function generateRecoveryCodes(): Promise<ActionState> {
  try {
    const { codes } = await api<{ codes: string[] }>('/v1/me/recovery-codes', { method: 'POST' });
    revalidatePath('/account');
    return { codes };
  } catch (err) {
    return failure(err);
  }
}

export async function revokePasskey(id: string): Promise<ActionState> {
  try {
    await api(`/v1/me/passkeys/${id}`, { method: 'DELETE' });
    revalidatePath('/account');
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function startContact(target: {
  type: 'EMAIL' | 'PHONE';
  value: string;
}): Promise<ActionState> {
  try {
    await api('/v1/me/contacts/start', { method: 'POST', body: target });
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function verifyContact(code: string): Promise<ActionState> {
  try {
    await api('/v1/me/contacts/verify', { method: 'POST', body: { code } });
    revalidatePath('/account');
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function removeContact(id: string): Promise<ActionState> {
  try {
    await api(`/v1/me/contacts/${id}`, { method: 'DELETE' });
    revalidatePath('/account');
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function revokeConsent(clientId: string) {
  await api(`/v1/me/consents/${encodeURIComponent(clientId)}`, { method: 'DELETE' });
  revalidatePath('/account');
}

export async function revokeSession(id: string) {
  await api(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  revalidatePath('/account');
}

/** Ends every other session of the account (needs step-up); this browser stays signed in. */
export async function signOutOtherSessions(): Promise<ActionState> {
  try {
    await api('/v1/me/sessions/sign-out-others', { method: 'POST' });
  } catch (err) {
    return failure(err);
  }
  revalidatePath('/account');
  return { ok: true };
}

/**
 * Deletes the Authora account (step-up and the typed word DELETE). The API refuses while the
 * user is the last owner of an organization. Afterwards this browser's portal session ends.
 */
export async function deleteAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const confirm = String(formData.get('confirm') ?? '');
  if (confirm !== 'DELETE') return { error: 'Type DELETE to confirm.' };
  try {
    await api('/v1/me', { method: 'DELETE', body: { confirm } });
  } catch (err) {
    return failure(err);
  }
  await sessionStore.clear();
  redirect('/');
}

// ─── Organization settings ───────────────────────────────────────────────────

export async function renameOrganization(
  orgId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = { name: String(formData.get('name') ?? '') };
  const parsed = createOrganizationSchema.safeParse(values);
  if (!parsed.success)
    return { values, fieldErrors: { name: 'Enter a name of 2 to 100 characters.' } };
  try {
    await api(`/v1/organizations/${orgId}`, { method: 'PATCH', body: parsed.data });
  } catch (err) {
    return { ...failure(err), values };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Owners only, with step-up and the organization's name typed exactly. */
export async function deleteOrganization(
  orgId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const confirmName = String(formData.get('confirmName') ?? '');
  try {
    await api(`/v1/organizations/${orgId}`, { method: 'DELETE', body: { confirmName } });
  } catch (err) {
    return failure(err);
  }
  revalidatePath('/', 'layout');
  redirect('/');
}

// ─── Organization users (ADR 0010) ───────────────────────────────────────────

/** Revoke, block, unblock or remove one user of the organization (admins, step-up). */
export async function manageOrgUser(
  orgId: string,
  subject: string,
  action: 'revoke' | 'block' | 'unblock' | 'remove',
): Promise<ActionState> {
  const base = `/v1/organizations/${orgId}/users/${encodeURIComponent(subject)}`;
  try {
    if (action === 'remove') await api(base, { method: 'DELETE' });
    else await api(`${base}/${action}`, { method: 'POST' });
  } catch (err) {
    return failure(err);
  }
  revalidatePath(`/orgs/${orgId}/users`, 'layout');
  return { ok: true };
}

// ─── Team ────────────────────────────────────────────────────────────────────

export async function inviteMember(
  orgId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await api(`/v1/organizations/${orgId}/invitations`, {
      method: 'POST',
      body: {
        email: String(formData.get('email') ?? ''),
        role: String(formData.get('role') ?? ''),
      },
    });
    revalidatePath(`/orgs/${orgId}/members`);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function revokeInvitation(orgId: string, invitationId: string) {
  await api(`/v1/organizations/${orgId}/invitations/${invitationId}`, { method: 'DELETE' });
  revalidatePath(`/orgs/${orgId}/members`);
}

export async function changeMemberRole(
  orgId: string,
  membershipId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await api(`/v1/organizations/${orgId}/members/${membershipId}`, {
      method: 'PATCH',
      body: { role: String(formData.get('role') ?? '') },
    });
    revalidatePath(`/orgs/${orgId}/members`);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function removeMember(
  orgId: string,
  membershipId: string,
  leaving: boolean,
): Promise<ActionState> {
  try {
    await api(`/v1/organizations/${orgId}/members/${membershipId}`, { method: 'DELETE' });
  } catch (err) {
    return failure(err);
  }
  if (leaving) redirect('/');
  revalidatePath(`/orgs/${orgId}/members`);
  return { ok: true };
}

export async function acceptInvitation(
  token: string,
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  let orgId: string;
  try {
    const res = await api<{ organization: { id: string } }>('/v1/invitations/accept', {
      method: 'POST',
      body: { token },
    });
    orgId = res.organization.id;
  } catch (err) {
    return failure(err);
  }
  redirect(`/orgs/${orgId}`);
}
