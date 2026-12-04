import { Global, Module } from '@nestjs/common';
import { KeysModule } from '../keys/index.js';
import { WEBHOOK_FETCH, WebhookService } from './webhook.service.js';

@Global()
@Module({
  imports: [KeysModule],
  providers: [WebhookService, { provide: WEBHOOK_FETCH, useValue: globalThis.fetch }],
  exports: [WebhookService, WEBHOOK_FETCH],
})
export class WebhooksModule {}

export {
  WEBHOOK_FETCH,
  WebhookService,
  signWebhookPayload,
  type WebhookFetch,
} from './webhook.service.js';
