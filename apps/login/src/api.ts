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
  /** Present when the prompt is consent. `required: false` means the server may skip the screen. */
  consent?: { required: boolean; scopes: { scope: string; description: string }[] };
}

/** Client for the interaction API. Same origin, so the interaction cookie travels automatically. */
export function interactionApi(uid: string) {
  const base = `/interaction/${encodeURIComponent(uid)}/api`;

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
    details: () => request<InteractionDetails>('GET', ''),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  };
}

export type InteractionApi = ReturnType<typeof interactionApi>;
