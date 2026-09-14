/**
 * Message catalog for the strings the backend sends to a user by e-mail
 * (Settings: data-export delivery and verification codes).
 *
 * The catalog is keyed by `auth.users.preferred_language` (SET-010), which is
 * what makes the language selector in Preferences a real control: changing it
 * changes the text of the messages the server sends. In-app copy is authored in
 * the patient app and is deliberately not driven from here.
 *
 * A language with no entry falls back to Persian — the product ships Persian
 * first, so an unknown tag must never produce an English message by accident.
 */

export type MessageKey =
  | 'export.subject'
  | 'export.body'
  | 'challenge.subject.pin'
  | 'challenge.body.pin'
  | 'challenge.subject.erase'
  | 'challenge.body.erase'
  // OPS-100 — neutral defaults for push/email notification content. These are
  // deliberately clinical-data-free: the notification pipeline may only send
  // recipient-authored content (custom_subject/custom_body) or this neutral
  // copy — never unreviewed health context.
  | 'notification.default.subject'
  | 'notification.default.body';

const MESSAGES: Record<string, Record<MessageKey, string>> = {
  fa: {
    'export.subject': 'YARA — خروجی اطلاعات حساب',
    'export.body': [
      'سلام.',
      '',
      'فایل CSV پیوست، نسخهٔ قابل‌مطالعه از اطلاعاتی است که این حساب روی سرور نگه داشته است: {{rows}} رکورد در {{tables}} جدول.',
      'این فایل برای شما ارسال می‌شود و روی سرور نگه داشته نمی‌شود.',
      'اگر این درخواست را نکرده‌اید، رمز ورود حساب خود را عوض کنید و از بخش «حریم خصوصی و داده‌های من» ورودی‌ها را بررسی کنید.',
    ].join('\n'),
    'challenge.subject.pin': 'YARA — کد بازیابی قفل برنامه',
    'challenge.body.pin': [
      'کد تأیید شما: {{code}}',
      '',
      'این کد برای تعیین دوبارهٔ رمز ورود به برنامه استفاده می‌شود و ۱۰ دقیقه اعتبار دارد.',
      'اگر شما چنین درخواستی نکرده‌اید، این پیام را نادیده بگیرید و رمز ورود حساب خود را تغییر دهید.',
    ].join('\n'),
    'challenge.subject.erase': 'YARA — کد تأیید حذف دائمی اطلاعات',
    'challenge.body.erase': [
      'کد تأیید شما: {{code}}',
      '',
      'این کد برای حذف دائمی اطلاعات حساب استفاده می‌شود و ۱۰ دقیقه اعتبار دارد.',
      'اگر شما چنین درخواستی نکرده‌اید، این پیام را نادیده بگیرید و رمز ورود حساب خود را تغییر دهید.',
    ].join('\n'),
    'notification.default.subject': 'YARA — اعلان جدید حساب',
    'notification.default.body': 'پیام جدیدی برای شما ثبت شد. برای مشاهده وارد برنامه شوید.',
  },
  en: {
    'export.subject': 'YARA — your account data export',
    'export.body': [
      'Hello.',
      '',
      'The attached CSV is a readable copy of what this account holds on the server: {{rows}} rows across {{tables}} tables.',
      'The file is sent to you and is not stored on the server.',
      'If you did not request this, change your account password and review the entries under "Privacy and my data".',
    ].join('\n'),
    'challenge.subject.pin': 'YARA — app lock recovery code',
    'challenge.body.pin': [
      'Your verification code: {{code}}',
      '',
      'This code sets a new app access PIN and is valid for 10 minutes.',
      'If you did not request this, ignore the message and change your account password.',
    ].join('\n'),
    'challenge.subject.erase': 'YARA — permanent data deletion code',
    'challenge.body.erase': [
      'Your verification code: {{code}}',
      '',
      'This code confirms permanent deletion of the account data and is valid for 10 minutes.',
      'If you did not request this, ignore the message and change your account password.',
    ].join('\n'),
    'notification.default.subject': 'YARA — new account notification',
    'notification.default.body': 'You have a new message. Open the app to view it.',
  },
};

const FALLBACK_LANGUAGE = 'fa';

export function resolveMessageLanguage(
  preferred: string | null | undefined,
): string {
  const tag = (preferred ?? '').split(/[-_]/)[0].toLowerCase();
  return Object.prototype.hasOwnProperty.call(MESSAGES, tag)
    ? tag
    : FALLBACK_LANGUAGE;
}

/** `params` values are inserted literally; they are never re-scanned. */
export function renderMessage(
  preferred: string | null | undefined,
  key: MessageKey,
  params: Record<string, string | number> = {},
): string {
  const language = resolveMessageLanguage(preferred);
  const template =
    MESSAGES[language][key] ?? MESSAGES[FALLBACK_LANGUAGE][key];
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : '',
  );
}
