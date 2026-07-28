import { Notification } from '../../../entities/notification/notification.entity';

export interface NotificationProvider {
  send(notification: Notification): Promise<void>;
  getName(): string;
}
