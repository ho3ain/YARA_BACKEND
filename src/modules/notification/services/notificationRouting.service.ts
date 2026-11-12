import { Injectable } from '@nestjs/common';
import { NotificationPreferences } from 'src/entities/notification/notification-preferences.entity';
import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';
import { NotificationChannel } from '../enums/notification-channel.enum';

/** دسته‌بندی‌های پیام پخش‌شونده؛ با نام سوییچ‌های تنظیمات یکی است. */
export type BroadcastCategory =
  'product_news' | 'health_tips' | 'rewards' | 'offers';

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
    meta?: Record<string, unknown> | null,
  ): boolean {
    // ۱. چک کردن لایه اول: آیا کانال کلاً غیرفعال است؟
    if (channel === NotificationChannel.EMAIL && !pref.email_enabled)
      return false;
    if (channel === NotificationChannel.PUSH && !pref.push_enabled)
      return false;
    if (channel === NotificationChannel.SMS && !pref.sms_enabled) return false;

    // ۲. لایهٔ دسته‌بندی (SET-004): اخبار، نکات سلامت، امتیازها و پیشنهادها.
    //
    // این لایه عمداً *پیش از* بررسی اولویت می‌آید اما فقط برای پیام‌های
    // پخش‌شونده: یک یادآوری دارو (REMINDER/ESCALATION) هرگز با خاموش‌کردن این
    // سوییچ‌ها حذف نمی‌شود، حتی اگر فرستنده دسته‌بندی را روی آن گذاشته باشد.
    // تنظیم «خاموش» در صفحهٔ «دسته‌بندی اعلان‌ها» نباید به عدم‌تحویل درمان بیانجامد.
    if (
      type === NotificationType.REMINDER ||
      type === NotificationType.ESCALATION
    ) {
      // no category filter for treatment messages
    } else {
      const category = (meta?.category ?? null) as BroadcastCategory | null;
      if (category && !this.categoryEnabled(pref, category)) return false;
    }

    // ۳. چک کردن لایه سوم: اولویت‌های حساس (Urgent همیشه باید برود مگر اینکه کاربر بلاک کرده باشد)
    if (priority === NotificationPriority.URGENT) return true;

    // ۴. Quiet Hours (بعداً: می‌تواند اینجا اضافه شود)
    // const isQuietHour = this.checkQuietHours(pref);
    // if (isQuietHour && priority !== NotificationPriority.URGENT) return false;

    return true;
  }

  /**
   * یک سوییچ، یک معنی: نام دسته‌بندی همان نام ستونی است که در
   * `notification_preferences` ذخیره می‌شود، پس صفحهٔ تنظیمات و مسیریابی
   * نمی‌توانند از هم جدا بشوند.
   */
  private categoryEnabled(
    pref: NotificationPreferences,
    category: BroadcastCategory,
  ): boolean {
    switch (category) {
      case 'product_news':
        return pref.category_product_news !== false;
      case 'health_tips':
        return pref.category_health_tips !== false;
      case 'rewards':
        return pref.category_rewards !== false;
      case 'offers':
        return pref.category_offers !== false;
      default:
        // دستهٔ ناشناخته فیلتر نمی‌شود؛ حذف یک پیام با نام دستهٔ اشتباه،
        // خراب‌تر از فرستادن یک پیام اضافی است.
        return true;
    }
  }
}
