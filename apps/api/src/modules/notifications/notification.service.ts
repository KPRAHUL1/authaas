import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env.js';

export interface SmsSender {
  send(to: string, body: string): Promise<void>;
}

/** Development-only SMS sender. Production adds a real provider (e.g. SNS) behind SmsSender. */
class ConsoleSmsSender implements SmsSender {
  private readonly logger = new Logger('ConsoleSms');
  async send(to: string, body: string) {
    this.logger.warn({ to }, `SMS (dev only): ${body}`);
  }
}

@Injectable()
export class NotificationService {
  private readonly mailer: Transporter;
  private readonly sms: SmsSender;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.mailer = createTransport(env.SMTP_URL);
    this.sms = new ConsoleSmsSender();
  }

  async send(channel: 'EMAIL' | 'PHONE', to: string, subject: string, text: string) {
    if (channel === 'EMAIL') {
      await this.mailer.sendMail({ from: this.env.MAIL_FROM, to, subject, text });
    } else {
      await this.sms.send(to, text);
    }
  }
}
