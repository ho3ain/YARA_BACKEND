import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationProvider } from './notificationProvider.interface';

@Injectable()
export class EmailProviderService implements NotificationProvider {
  private readonly logger = new Logger(EmailProviderService.name);

  async send(notification: Notification): Promise<void> {
    // 🔌 Integrate AWS SES / SendGrid / etc
    this.logger.log(
      `Sending Email to user ${notification.user_id}: ${notification.custom_subject}`,
    );

    return;
  }

  getName(): string {
    return 'EMAIL';
  }
}
