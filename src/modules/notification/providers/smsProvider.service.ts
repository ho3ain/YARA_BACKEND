import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * Stub SMS provider. Returns ACCEPTED — SMS gateways
 * (Twilio, MessageBird, etc.) typically only confirm acceptance.
 */
@Injectable()
export class SmsProviderService implements NotificationProvider {
  private readonly logger = new Logger(SmsProviderService.name);

  async send(notification: Notification): Promise<ProviderResult> {
    this.logger.log(`Sending SMS to user ${notification.user_id}`);
    return {
      status: 'ACCEPTED',
      provider_message_id: `sms-${Date.now()}`,
    };
  }

  getName(): string {
    return 'SMS';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
