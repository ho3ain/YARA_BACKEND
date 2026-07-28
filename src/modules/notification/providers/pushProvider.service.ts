import { Injectable, Logger } from '@nestjs/common';
import { Notification } from 'src/entities/notification/notification.entity';
import { NotificationProvider } from './notificationProvider.interface';

@Injectable()
export class PushProviderService implements NotificationProvider {
  private readonly logger = new Logger(PushProviderService.name);

  async send(notification: Notification): Promise<void> {
    // 🔌 Integrate Firebase / OneSignal / etc
    this.logger.log(`Sending Push to user ${notification.user_id}`);

    return;
  }

  getName(): string {
    return 'PUSH';
  }
}
