import type { Request } from 'express';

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
