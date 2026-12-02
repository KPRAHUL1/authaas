import 'server-only';
import { randomUUID } from 'node:crypto';
import type { ApiErrorBody } from '@authaas/shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { refreshSession } from './auth';
import { env } from './env';
import { sessionStore } from './session';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function requestIdHeader(): Promise<string> {
  const incoming = (await headers()).get('x-request-id');
  return incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
}

async function accessToken(canMutateCookies: boolean) {
  const session = await sessionStore.get();
  if (!session) redirect('/auth/login');
  if (session.expiresAt > Math.floor(Date.now() / 1000) + 30) return session.accessToken;
  if (!session.refreshToken) redirect('/auth/login');
  if (!canMutateCookies) redirect('/auth/refresh');

  try {
    return (await refreshSession(session)).accessToken;
  } catch {
    await sessionStore.clear().catch(() => undefined);
    redirect('/auth/login');
  }
}

/** Server-side call to the management API with the signed-in user's access token. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = init.method ?? 'GET';
  const token = await accessToken(method !== 'GET');
  const res = await fetch(`${env.apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'x-request-id': await requestIdHeader(),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 401) redirect('/auth/login');
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const err = (data as ApiErrorBody | undefined)?.error;
    throw new ApiError(res.status, err?.code ?? 'internal_error', err?.message ?? 'Request failed');
  }
  return data as T;
}

/** A streamed download (data exports): the API's response, to pass through unread. */
export async function apiDownload(path: string): Promise<Response> {
  const res = await fetch(`${env.apiUrl}${path}`, {
    headers: {
      authorization: `Bearer ${await accessToken(true)}`,
      'x-request-id': await requestIdHeader(),
    },
    cache: 'no-store',
  });
  if (res.status === 401) redirect('/auth/login');
  return res;
}

/** Read once per request: the organization layout and its pages both need these. */
export const getMe = cache(() => api<Me>('/v1/me'));
export const getOrg = cache((orgId: string) => api<Organization>(`/v1/organizations/${orgId}`));

// ─── Response types ──────────────────────────────────────────────────────────

export interface Me {
  id: string;
  displayName: string | null;
  memberships: { role: string; organization: { id: string; name: string; slug: string } }[];
}
export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: string;
}
export interface Application {
  id: string;
  name: string;
  type: 'WEB' | 'SPA' | 'NATIVE' | 'API';
  environment: 'DEVELOPMENT' | 'PRODUCTION';
  status: string;
  clientId: string;
  /** APIs only: the access-token audience. */
  identifier: string | null;
  hasSecret: boolean;
  secretRotatedAt: string | null;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  allowedOrigins: string[];
  createdAt: string;
}
/** A domain the organization claims for its API identifiers (ADR 0009). */
export interface Domain {
  id: string;
  domain: string;
  verifiedAt: string | null;
  createdAt: string;
  /** The TXT record that proves control of the domain. */
  record: { type: 'TXT'; name: string; value: string };
}
/** What "Try sign-in" learned: the claims the app would receive. No tokens. */
export interface TrySignInResult {
  claims: Record<string, unknown>;
  scopes: string[];
}
export interface Passkey {
  id: string;
  label: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}
export interface StepUp {
  /** Until when this session may change passkeys and recovery methods; null if not verified. */
  verifiedUntil: string | null;
}
export interface RecoveryCodeStatus {
  remaining: number;
  generatedAt: string | null;
}
export interface Contact {
  id: string;
  type: 'EMAIL' | 'PHONE';
  value: string;
  verifiedAt: string;
}
export type Role = 'OWNER' | 'ADMIN' | 'MEMBER';
export interface Member {
  id: string;
  userId: string;
  displayName: string | null;
  email: string | null;
  role: Role;
  joinedAt: string;
}
export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
}
export interface ConnectedApp {
  clientId: string;
  application: string;
  organization: string;
  scopes: string[];
  grantedAt: string;
  updatedAt: string;
}
/** A provider session ("Active sessions & devices"). `id` is the session uid. */
export interface Session {
  id: string;
  current: boolean;
  signedInAt: string | null;
  lastActiveAt: string | null;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  applications: string[];
}
export interface OrgUser {
  subject: string;
  firstSeenAt: string;
  lastSeenAt: string;
  blockedAt: string | null;
  /** Only while the user lets one of the organization's apps see it. */
  email: string | null;
}
export interface OrgUserPage {
  users: OrgUser[];
  nextOffset: number | null;
}
export interface OrgUserDetail extends OrgUser {
  applications: {
    clientId: string;
    name: string;
    scopes: string[];
    consentedAt: string | null;
    activeGrants: number;
  }[];
  recentSignIns: {
    id: string;
    occurredAt: string;
    action: string;
    outcome: string;
    clientId: string | null;
    /** Admins and owners only. */
    ip?: string | null;
    userAgent?: string | null;
  }[];
}
export interface AuditEvent {
  id: string;
  occurredAt: string;
  action: string;
  outcome: string;
  targetType: string | null;
  targetId: string | null;
  ip: string | null;
}
