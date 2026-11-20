'use server';

import {
  createApplicationSchema,
  createOrganizationSchema,
  ErrorCodes,
  updateApplicationSchema,
} from '@authaas/shared';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, ApiError, type Application } from '@/lib/api';
import { env } from '@/lib/env';
import { safeReturnTo } from '@/lib/return-to';
import { stepUpStore } from '@/lib/session';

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

export type FieldErrors = Partial<Record<'name' | 'redirectUri', string>>;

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
  const parsed = updateApplicationSchema.safeParse({
    name: formData.get('name'),
    redirectUris: lines(formData.get('redirectUris')),
    postLogoutRedirectUris: lines(formData.get('postLogoutRedirectUris')),
    allowedOrigins: lines(formData.get('allowedOrigins')),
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
  await api(`/v1/me/sessions/${id}`, { method: 'DELETE' });
  revalidatePath('/account');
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
