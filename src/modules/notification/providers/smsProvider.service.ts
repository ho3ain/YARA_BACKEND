import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * SmsProviderService (OPS-100 — delivery truth).
 *
 * This repository has NO SMS gateway integration (no Twilio/MessageBird/
 * Kavenegar dependency or credentials). The previous stub returned ACCEPTED
 * with a fabricated `sms-<timestamp>` id — fake provider success, which
 * OPS-100 removes.
 *
 * Truthful behaviour: FAILED + PROVIDER_NOT_CONFIGURED. NEVER ACCEPTED,
 * NEVER DELIVERED, no fabricated provider response. Installing/configuring a
 * real SMS provider is an explicit external act (deferred — requires
 * credentials); when it lands, `send` must return ACCEPTED only for an
 * actual gateway acceptance.
 */
@Injectable()
export class SmsProviderService implements NotificationProvider {
  private readonly logger = new Logger(SmsProviderService.name);

  async send(notification: Notification): Promise<ProviderResult> {
    this.logger.warn(
      `SMS delivery for user ${notification.user_id} attempted but no SMS provider is integrated — reporting PROVIDER_NOT_CONFIGURED`,
    );
    return {
      status: 'FAILED',
      error_code: 'PROVIDER_NOT_CONFIGURED',
      error_message:
        'no SMS provider is integrated in this deployment (gateway credentials required)',
    };
  }

  getName(): string {
    return 'SMS';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
