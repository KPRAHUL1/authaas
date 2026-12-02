import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { ErrorCodes } from '@authaas/shared';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';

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
      await this.mailer.sendMail({ from: this.env.MAIL_FROM, to, subject, text });
    } else {
      this.assertDeliverable(channel);
      await this.sms!.send(to, text);
    }
  }
}
