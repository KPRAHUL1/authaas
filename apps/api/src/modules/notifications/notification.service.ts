import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { ErrorCodes } from '@authaas/shared';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';

const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ESOCKET',
  'EAI_AGAIN',
  'Throttling',
  'ServiceUnavailable',
]);

const MAX_ATTEMPTS = 3;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderEmailHtml(subject: string, text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#272d3a">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f7f8fb;font-family:system-ui,-apple-system,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e4e7ef;border-radius:14px;padding:28px">
<tr><td>
<p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#1f4bff">Authora</p>
<h1 style="margin:0 0 18px;font-size:20px;line-height:1.3;color:#0b0d12">${escapeHtml(subject)}</h1>
${paragraphs}
<hr style="border:0;border-top:1px solid #eceff5;margin:22px 0 14px">
<p style="margin:0;font-size:12px;color:#687082">Passwordless security powered by Authora.</p>
</td></tr></table></body></html>`;
}

function isTransient(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; responseCode?: number; name?: string };
  if (e.code && TRANSIENT_CODES.has(e.code)) return true;
  if (e.name && TRANSIENT_CODES.has(e.name)) return true;
  return typeof e.responseCode === 'number' && e.responseCode >= 400 && e.responseCode < 500;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === MAX_ATTEMPTS || !isTransient(err)) throw err;
      await new Promise((r) => setTimeout(r, 150 * 2 ** (attempt - 1)));
    }
  }
  throw lastErr;
}

export interface SmsSender {
  send(to: string, body: string): Promise<void>;
}

/** Development-only SMS sender: writes the message (including codes) to the log. */
class ConsoleSmsSender implements SmsSender {
  private readonly logger = new Logger('ConsoleSms');
  async send(to: string, body: string) {
    this.logger.warn({ to }, `SMS (dev only): ${body}`);
  }
}

/** AWS SNS direct publish. Requires an SNS SMS origination identity in the target region. */
class SnsSmsSender implements SmsSender {
  private readonly client = new SNSClient({});
  async send(to: string, body: string) {
    await this.client.send(
      new PublishCommand({
        PhoneNumber: to,
        Message: body,
        MessageAttributes: {
          'AWS.SNS.SMS.SMSType': { DataType: 'String', StringValue: 'Transactional' },
        },
      }),
    );
  }
}

@Injectable()
export class NotificationService implements OnModuleDestroy {
  private readonly mailer: Transporter;
  private readonly sms?: SmsSender;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.mailer = createTransport({
      url: env.SMTP_URL,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });
    this.sms =
      env.SMS_PROVIDER === 'sns'
        ? new SnsSmsSender()
        : env.SMS_PROVIDER === 'console'
          ? new ConsoleSmsSender()
          : undefined;
  }

  onModuleDestroy() {
    this.mailer.close();
  }

  /** Rejects channels this deployment cannot deliver to. Call before any account lookup. */
  assertDeliverable(channel: 'EMAIL' | 'PHONE') {
    if (channel === 'PHONE' && !this.sms) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Phone numbers are not supported yet. Please use an email address.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  async send(channel: 'EMAIL' | 'PHONE', to: string, subject: string, text: string) {
    if (channel === 'EMAIL') {
      const html = renderEmailHtml(subject, text);
      await withRetry(() =>
        this.mailer.sendMail({ from: this.env.MAIL_FROM, to, subject, text, html }),
      );
    } else {
      this.assertDeliverable(channel);
      await withRetry(() => this.sms!.send(to, text));
    }
  }
}
