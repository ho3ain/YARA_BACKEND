import { Injectable } from '@nestjs/common';
import { NotificationPreferences } from 'src/entities/notification/notification-preferences.entity';
import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';
import { NotificationChannel } from '../enums/notification-channel.enum';

@Injectable()
export class NotificationRoutingService {
  /**
   * بررسی می‌کند که آیا یک نوتیفیکیشن با توجه به ترجیحات و اولویت اجازه ارسال دارد یا خیر
   */
  shouldDispatch(
    pref: NotificationPreferences,
    channel: NotificationChannel,
    priority: NotificationPriority,
    type: NotificationType,
  ): boolean {
    // ۱. چک کردن لایه اول: آیا کانال کلاً غیرفعال است؟
    if (channel === NotificationChannel.EMAIL && !pref.email_enabled)
      return false;
    if (channel === NotificationChannel.PUSH && !pref.push_enabled)
      return false;
    if (channel === NotificationChannel.SMS && !pref.sms_enabled) return false;

    // ۲. چک کردن لایه دوم: اولویت‌های حساس (Urgent همیشه باید برود مگر اینکه کاربر بلاک کرده باشد)
    if (priority === NotificationPriority.URGENT) return true;

    // ۳. چک کردن لایه سوم: Quiet Hours (می‌توان بعداً اینجا اضافه کرد)
    // const isQuietHour = this.checkQuietHours(pref);
    // if (isQuietHour && priority !== NotificationPriority.URGENT) return false;

    return true;
  }
}
