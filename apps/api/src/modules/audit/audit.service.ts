import { Injectable, Logger } from '@nestjs/common';
import type { AuditOutcome, Prisma } from '@authaas/db';
import type { RequestMeta } from '../../common/request-meta.js';
import { PrismaService } from '../../infra/prisma.service.js';

export interface AuditEntry {
  action: string;
  outcome: AuditOutcome;
  organizationId?: string | null;
  actorUserId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonObject;
  meta?: RequestMeta;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Records a security or administrative event. Never throws: auditing must not break login. */
  async record(entry: AuditEntry): Promise<void> {
    const { meta, ...rest } = entry;
    try {
      await this.prisma.auditEvent.create({ data: { ...rest, ...meta } });
    } catch (err) {
      this.logger.error({ err, action: entry.action }, 'Failed to write audit event');
    }
  }
}
