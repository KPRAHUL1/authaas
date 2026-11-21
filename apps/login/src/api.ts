import type { ApiErrorBody } from '@authaas/shared';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface InteractionDetails {
  prompt: string;
  client: { name: string; organization?: string };
  signedUp: boolean;
  /** The signed-in user is blocked by this app's organization; signing in again is refused. */
  blocked?: boolean;
  /** Present when the prompt is consent. `required: false` means the server may skip the screen. */
  consent?: { required: boolean; scopes: { scope: string; description: string }[] };
}

/** Client for the interaction API. Same origin, so the interaction cookie travels automatically. */
export function interactionApi(uid: string) {
  const { request, post } = client(`/interaction/${encodeURIComponent(uid)}/api`);
  return {
    details: () => request<InteractionDetails>('GET', ''),
    post,
  };
}

export type InteractionApi = ReturnType<typeof interactionApi>;

/** Account ceremonies (step-up, add a passkey) and recovery cancellation, outside any sign-in. */
export const accountApi = client('/interaction/account/api');

function client(base: string) {
  async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      credentials: 'same-origin',
    });
    const data: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const err = (data as ApiErrorBody | undefined)?.error;
      throw new ApiError(err?.code ?? 'internal_error', err?.message ?? 'Something went wrong.');
    }
    return data as T;
  }

  return {
    request,
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  };
}
