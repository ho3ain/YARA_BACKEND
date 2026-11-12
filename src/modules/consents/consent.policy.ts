/**
 * The consent matrix, as the server understands it.
 *
 * Versions live here rather than in the client so a policy text can change with
 * a server deploy: the client asks for `policy_version` and compares it with
 * the version the user last acted on (see `ConsentStateDto.needs_reask`).
 * Rewriting the constant without bumping the number is what forces a re-ask.
 */
import { ConsentPurpose } from './consent-purpose.enum';

export const CURRENT_POLICY_VERSION = 'v1.1';

export type ConsentPolicyEntry = {
  purpose: ConsentPurpose;
  /** Persian label for the row title. */
  title_fa: string;
  /** Persian one-paragraph explanation of what the consent turns on. */
  description_fa: string;
  /**
   * `false` = the user cannot switch it off, because the product cannot run
   * without it (account, security, the treatment data the user enters).
   * The client renders such a row as locked, never as a dead switch.
   */
  user_controlled: boolean;
  /** Which legal document governs this purpose. */
  document: 'terms' | 'privacy' | 'legal-notice';
};

export const CONSENT_POLICY: readonly ConsentPolicyEntry[] = [
  {
    purpose: ConsentPurpose.ESSENTIAL,
    title_fa: 'ضروری',
    description_fa:
      'برای ساخت حساب، امنیت ورود، ذخیرهٔ اطلاعات درمانی که خودتان ثبت می‌کنید و یادآوری داروها. بدون این بخش، برنامه کار نمی‌کند.',
    user_controlled: false,
    document: 'privacy',
  },
  {
    purpose: ConsentPurpose.ANALYTICS,
    title_fa: 'تحلیل و آمار',
    description_fa:
      'اندازه‌گیری بی‌نامِ چگونگی استفاده از برنامه، برای اولویت‌بندی بهبودها. با خاموش‌کردن این گزینه، هیچ داده‌ای برای شمارش ارسال نمی‌شود.',
    user_controlled: true,
    document: 'privacy',
  },
  {
    purpose: ConsentPurpose.SURVEY,
    title_fa: 'نظرسنجی',
    description_fa:
      'درخواست‌های دوره‌ایِ بازخورد و پرسش‌های کوتاه دربارهٔ تجربهٔ استفاده. این گزینه روی یادآوری داروها اثری ندارد.',
    user_controlled: true,
    document: 'terms',
  },
  {
    purpose: ConsentPurpose.HEALTH_DATA,
    title_fa: 'داده‌های سلامت',
    description_fa:
      'همگام‌سازی دادهٔ سلامت از اتصال‌های دستگاه و اشتراک‌گذاری گزارش درمان با مخاطبان شبکهٔ مراقبت. با خاموش‌کردن آن، اتصال جدید یا اشتراک‌گذاری جدیدی ساخته نمی‌شود.',
    user_controlled: true,
    document: 'privacy',
  },
];

export const POLICY_BY_PURPOSE: ReadonlyMap<
  ConsentPurpose,
  ConsentPolicyEntry
> = new Map(CONSENT_POLICY.map((entry) => [entry.purpose, entry]));
