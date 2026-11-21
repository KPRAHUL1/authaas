import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export const requestMeta = (req: Request): RequestMeta => ({
  ip: req.ip,
  userAgent: req.get('user-agent')?.slice(0, 512),
  requestId: req.id ? String(req.id) : undefined,
});

/**
 * The id users quote to support: the one already assigned (pino-http), else a well-formed
 * `X-Request-Id` from the edge, else a new one. Remembered on the request.
 */
export function requestId(req: IncomingMessage & { id?: unknown }): string {
  if (req.id) return String(req.id);
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.id = id;
  return id;
}
