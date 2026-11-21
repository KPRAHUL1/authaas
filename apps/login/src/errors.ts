import { ErrorCodes, type ErrorCode } from '@authaas/shared';
import { ApiError, NETWORK_ERROR } from './api.js';

/**
 * Every failure the hosted login can show, and its copy, in one place. Pure functions so they
 * can be tested without a browser.
 */

/** Page-level failures. `expired`, `misconfigured` and `denied` end the flow on this screen. */
export type ProblemKind =
  'expired' | 'misconfigured' | 'denied' | 'rate_limited' | 'server' | 'not_found';

export interface Problem {
  kind: ProblemKind;
  title: string;
  message: string;
  /** Request id the user can quote to support. */
  requestId?: string;
  retryAfterSeconds?: number;
}

/** Problems after which nothing on this sign-in screen can succeed. */
export const ENDS_FLOW: ReadonlySet<ProblemKind> = new Set(['expired', 'misconfigured', 'denied']);

const PAGES: Record<ProblemKind, { title: string; message: string }> = {
  expired: {
    title: 'This sign-in session has ended',
    message:
      'For your security, a sign-in page works once and only for 10 minutes. Start signing in again from the app.',
  },
  misconfigured: {
    title: 'This app can’t sign you in right now',
    message:
      'The app sent a sign-in request we can’t accept, so we stopped here to keep your account safe. Nothing was shared with the app. Please let the app’s support team know and quote the reference below.',
  },
  denied: {
    title: 'Sign-in isn’t possible',
    message:
      'This account can’t sign in right now. If you think this is a mistake, contact the app’s support team and quote the reference below.',
  },
  rate_limited: {
    title: 'Too many attempts',
    message: 'To protect accounts, we paused sign-in from your network for a moment.',
  },
  server: {
    title: 'Something went wrong on our side',
    message:
      'Please try again in a moment. If it keeps happening, contact support and quote the reference below.',
  },
  not_found: {
    title: 'Start from the app',
    message:
      'To sign in, open the app or website you want to use and choose “Sign in”. It brings you back here.',
  },
};

/**
 * Server error codes (packages/shared/src/errors.ts). `kind` makes it a page; `inline` replaces
 * the server's message on the form. Without either, the server's message is shown: those are
 * written for end users and are more specific than anything generic here.
 */
const API_CODES: Partial<
  Record<ErrorCode | typeof NETWORK_ERROR, { kind?: ProblemKind; inline?: string }>
> = {
  [NETWORK_ERROR]: {
    kind: 'server',
    inline: 'We couldn’t reach the server. Check your connection and try again.',
  },
  [ErrorCodes.INTERACTION_EXPIRED]: { kind: 'expired' },
  [ErrorCodes.UNAUTHENTICATED]: { kind: 'expired' },
  [ErrorCodes.ACCOUNT_DISABLED]: { kind: 'denied' },
  [ErrorCodes.FORBIDDEN]: { kind: 'denied' },
  [ErrorCodes.RATE_LIMITED]: { kind: 'rate_limited' },
  [ErrorCodes.INTERNAL]: { kind: 'server' },
  [ErrorCodes.CHALLENGE_INVALID]: { inline: 'That took too long. Please try your passkey again.' },
  [ErrorCodes.PASSKEY_NOT_RECOGNIZED]: {
    inline:
      'We don’t recognize this passkey; it may have been removed. Try another one, or recover your account.',
  },
};

/** OIDC errors the provider sends to /error (they could not go back to the app). */
const OIDC_CODES: Record<string, ProblemKind> = {
  interaction_expired: 'expired',
  access_denied: 'denied',
  invalid_client: 'misconfigured',
  invalid_redirect_uri: 'misconfigured',
  unauthorized_client: 'misconfigured',
  invalid_request: 'misconfigured',
  invalid_request_uri: 'misconfigured',
  invalid_request_object: 'misconfigured',
  request_not_supported: 'misconfigured',
  request_uri_not_supported: 'misconfigured',
  registration_not_supported: 'misconfigured',
  unsupported_response_type: 'misconfigured',
  unsupported_response_mode: 'misconfigured',
  invalid_scope: 'misconfigured',
  invalid_target: 'misconfigured',
  server_error: 'server',
  temporarily_unavailable: 'server',
};

/** Only well-formed ids are shown: /error is a link anyone can craft. */
export const safeRequestId = (id: unknown) =>
  typeof id === 'string' && /^[\w-]{8,64}$/.test(id) ? id : undefined;

/** "Back to the app" targets: an http(s) origin and nothing else. */
export const safeHomeUrl = (url: unknown) =>
  typeof url === 'string' && /^https?:\/\/[^/?#\s]+$/.test(url) ? url : undefined;

/** "in 45 seconds", "in 3 minutes", "in 2 hours". */
export function retryIn(seconds: number): string {
  const unit = (n: number, word: string) => `in ${n} ${word}${n === 1 ? '' : 's'}`;
  if (seconds < 60) return unit(Math.max(1, Math.ceil(seconds)), 'second');
  if (seconds < 3600) return unit(Math.ceil(seconds / 60), 'minute');
  return unit(Math.ceil(seconds / 3600), 'hour');
}

export function problem(
  kind: ProblemKind,
  extra: { requestId?: string; retryAfterSeconds?: number } = {},
): Problem {
  const page = PAGES[kind];
  const message =
    kind === 'rate_limited'
      ? `${page.message} Please try again ${retryIn(extra.retryAfterSeconds ?? 60)}.`
      : page.message;
  return { kind, ...page, message, ...extra };
}

/** What a failed API call means. */
export function apiProblem(err: ApiError): Problem & { inline: string } {
  const entry = API_CODES[err.code as keyof typeof API_CODES];
  const extra = {
    requestId: safeRequestId(err.requestId),
    retryAfterSeconds: err.retryAfterSeconds,
  };
  if (entry?.kind) {
    const p = problem(entry.kind, extra);
    const inline =
      entry.inline ??
      (entry.kind === 'rate_limited'
        ? `Too many attempts. Please try again ${retryIn(err.retryAfterSeconds ?? 60)}.`
        : entry.kind === 'server'
          ? 'Something went wrong on our side. Please try again.'
          : p.message);
    return { ...p, inline };
  }
  // Not a page: the form shows the message and the user can try again.
  return { ...problem('server', extra), inline: entry?.inline ?? err.message };
}

/** A failure while loading the sign-in page: always a page. */
export const loadProblem = (err: unknown): Problem =>
  err instanceof ApiError ? apiProblem(err) : problem('server');

/** The /error page: an OIDC error code and our request id, both from the query string. */
export function oidcProblem(code: string | null, ref: string | null): Problem {
  const kind = (code && Object.hasOwn(OIDC_CODES, code) && OIDC_CODES[code]) || 'server';
  return problem(kind, { requestId: safeRequestId(ref) });
}

/**
 * Why a WebAuthn call failed, from the DOMException name (also kept by @simplewebauthn's
 * WebAuthnError) and its code. `undefined`: not a WebAuthn failure.
 */
export type PasskeyFailure =
  'aborted' | 'cancelled' | 'unsupported' | 'already_registered' | 'security' | 'failed';

export function passkeyFailure(err: unknown): PasskeyFailure | undefined {
  if (!(err instanceof Error) && !(typeof err === 'object' && err && 'name' in err)) {
    return undefined;
  }
  const { name, message } = err as { name?: string; message?: string };
  // @simplewebauthn's codes are strings; a DOMException's `code` is a legacy number.
  const raw = (err as { code?: unknown }).code;
  const code = typeof raw === 'string' ? raw : undefined;
  if (code === 'ERROR_CEREMONY_ABORTED' || name === 'AbortError') return 'aborted';
  if (code === 'ERROR_INVALID_DOMAIN' || code === 'ERROR_INVALID_RP_ID') return 'security';
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') return 'already_registered';
  if (code?.startsWith('ERROR_AUTHENTICATOR_MISSING_')) return 'unsupported';
  if (code === 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG') return 'unsupported';
  switch (name) {
    // The user closed the prompt, it timed out, or no passkey was available.
    case 'NotAllowedError':
      return 'cancelled';
    case 'NotSupportedError':
    case 'ConstraintError':
      return 'unsupported';
    case 'InvalidStateError':
      return 'already_registered';
    case 'SecurityError':
      return 'security';
    case 'UnknownError':
      return 'failed';
  }
  // @simplewebauthn throws plain Errors when the browser has no WebAuthn (or no autofill).
  if (message && /does not support WebAuthn|WebAuthn is not supported/.test(message)) {
    return 'unsupported';
  }
  return code?.startsWith('ERROR_') ? 'failed' : undefined;
}

const PASSKEY_COPY: Record<Exclude<PasskeyFailure, 'aborted' | 'unsupported'>, string> = {
  cancelled: 'The passkey prompt was closed or timed out. Please try again.',
  already_registered:
    'This device already has a passkey for this account. Go back and sign in with it instead.',
  security: 'Passkeys can’t run on this page right now. Please try again later.',
  failed: 'Your passkey couldn’t be used. Try again, or use another device or a security key.',
};

/** What the UI does with any failure from an action on the sign-in screen. */
export type Outcome =
  | { show: 'nothing' }
  | { show: 'inline'; message: string; requestId?: string }
  | { show: 'page'; problem: Problem }
  | { show: 'help' };

export function outcome(err: unknown): Outcome {
  if (err instanceof ApiError) {
    const p = apiProblem(err);
    if (ENDS_FLOW.has(p.kind)) return { show: 'page', problem: p };
    return {
      show: 'inline',
      message: p.inline,
      requestId: p.kind === 'server' && err.code === ErrorCodes.INTERNAL ? p.requestId : undefined,
    };
  }
  const failure = passkeyFailure(err);
  // Superseded by another passkey request (e.g. the autofill one): nothing went wrong.
  if (failure === 'aborted') return { show: 'nothing' };
  if (failure === 'unsupported') return { show: 'help' };
  if (failure) return { show: 'inline', message: PASSKEY_COPY[failure] };
  return { show: 'inline', message: 'Something went wrong. Please try again.' };
}

/** Plain message for pages without their own error handling (account ceremonies). */
export function errorMessage(err: unknown): string {
  const o = outcome(err);
  if (o.show === 'page') return o.problem.message;
  if (o.show === 'inline') return o.message;
  return 'This device can’t use passkeys. Try another browser or device, or a security key.';
}
