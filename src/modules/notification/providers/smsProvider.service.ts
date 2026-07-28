import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationProvider } from './notificationProvider.interface';

@Injectable()
export class SmsProviderService implements NotificationProvider {
  private readonly logger = new Logger(SmsProviderService.name);

  async send(notification: Notification): Promise<void> {
    // 🔌 Integrate Twilio / Kavenegar / etc here
    this.logger.log(
      `Sending SMS to user ${notification.user_id}: ${notification.custom_body}`,
    );

    // simulate success
    return;
  }

  getName(): string {
    return 'SMS';
  }
}
