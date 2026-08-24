import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * Stub email provider. Returns ACCEPTED — most email gateways
 * (SES, SendGrid, etc.) only confirm acceptance, not delivery.
 * Delivery is verified via webhook, which feeds NotificationAttempt
 * to DELIVERED.
 */
@Injectable()
export class EmailProviderService implements NotificationProvider {
  private readonly logger = new Logger(EmailProviderService.name);

  async send(notification: Notification): Promise<ProviderResult> {
    this.logger.log(
      `Sending Email to user ${notification.user_id}: ${notification.custom_subject}`,
    );
    return {
      status: 'ACCEPTED',
      provider_message_id: `email-${Date.now()}`,
    };
  }

  getName(): string {
    return 'EMAIL';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
