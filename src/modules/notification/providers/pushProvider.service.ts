import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from 'src/entities/notification/notification.entity';
import { UserDevice } from 'src/entities/auth/user-device.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

@Injectable()
export class PushProviderService implements NotificationProvider {
  private readonly logger = new Logger(PushProviderService.name);

  constructor(
    @InjectRepository(UserDevice)
    private readonly deviceRepo: Repository<UserDevice>,
  ) {}

  async send(notification: Notification): Promise<ProviderResult> {
    this.logger.log(`Preparing Push to user ${notification.user_id}`);

    const devices = await this.deviceRepo.find({
      where: { user_id: notification.user_id, is_active: true },
    });

    if (!devices.length) {
      this.logger.warn(`No active devices found for user ${notification.user_id}`);
      return {
        status: 'FAILED',
        provider_message_id: undefined,
      };
    }

    const payload = {
      title: notification.custom_subject || 'یادآور سلامت',
      body: notification.custom_body || 'پیام جدیدی دریافت کرده‌اید.',
      data: notification.metadata || {},
    };

    // In a real production setup, here we would inject Firebase Admin SDK or Expo Push SDK.
    // Example: await expo.sendPushNotificationsAsync(messages);
    this.logger.log(`[PUSH ABSTRACTION] Sending payload to ${devices.length} devices:`, JSON.stringify(payload));
    
    // Simulate successful dispatch for all tokens
    for (const device of devices) {
      this.logger.log(`[PUSH ABSTRACTION] Dispatched to token: ${device.device_token}`);
    }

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

