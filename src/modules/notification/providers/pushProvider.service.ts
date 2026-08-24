import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * Stub push provider. Returns ACCEPTED — push gateways
 * (Firebase, OneSignal, APNs) typically only confirm acceptance
 * synchronously.
 */
@Injectable()
export class PushProviderService implements NotificationProvider {
  private readonly logger = new Logger(PushProviderService.name);

  async send(notification: Notification): Promise<ProviderResult> {
    this.logger.log(`Sending Push to user ${notification.user_id}`);
    return {
      status: 'ACCEPTED',
      provider_message_id: `push-${Date.now()}`,
    };
  }

  getName(): string {
    return 'PUSH';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
