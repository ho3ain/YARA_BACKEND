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
  | 'notification.default.body'
  // OPS-101 — every notification/e-mail string the backend composes at
  // runtime lives here (keyed, interpolated, fa/en); module code passes
  // stable keys, never hard-coded copy.
  | 'notification.reminder.subject'
  | 'notification.reminder.body'
  | 'notification.medication.redacted'
  | 'notification.medication.redacted_with_id'
  | 'notification.reminder.push.subject'
  | 'notification.reminder.push.body'
  | 'notification.refill.status.body'
  | 'notification.support.subject.medication'
  | 'notification.support.subject.care'
  | 'notification.symptom.subject'
  | 'refill.status.PENDING'
  | 'refill.status.APPROVED'
  | 'refill.status.REJECTED'
  | 'refill.status.FULFILLED'
  | 'verification.approved.subject'
  | 'verification.approved.body'
  | 'verification.rejected.subject'
  | 'verification.rejected.body'
  | 'pharmacy.invite.accepted.subject'
  | 'pharmacy.invite.accepted.body'
  | 'invite.staff.email.subject'
  | 'invite.staff.email.body'
  | 'invite.staff.welcome.subject'
  | 'invite.staff.welcome.body'
  | 'auth.password_reset.email.subject'
  | 'auth.password_reset.email.body'
  | 'auth.password_reset.email.link'
  | 'auth.password_reset.notice.subject'
  | 'auth.password_reset.notice.body'
  | 'invite.member.email.subject'
  | 'invite.member.email.body'
  | 'invite.member.notification.subject'
  | 'invite.member.notification.body'
  | 'share.note.single_use'
  | 'share.note.readonly'
  | 'refill.status.subject'
  | 'invite.pharmacy.staff.subject'
  | 'invite.pharmacy.staff.body'
  | 'common.fallback.user'
  | 'common.fallback.patient';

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
    'notification.default.body':
      'پیام جدیدی برای شما ثبت شد. برای مشاهده وارد برنامه شوید.',
    'notification.reminder.subject': 'یادآوری',
    'notification.reminder.body':
      'یک یادآوری برای شما ثبت شد. برای مشاهده وارد برنامه شوید.',
    'notification.medication.redacted': 'دارو',
    'notification.reminder.push.subject': 'یادآور سلامت',
    'notification.reminder.push.body':
      'زمان انجام یکی از یادآورهای شما فرا رسیده است.',
    'notification.refill.status.body':
      'درخواست تمدید داروی شما از {{from}} به {{to}} تغییر کرد.',
    'notification.support.subject.medication': 'دارو',
    'notification.support.subject.care': 'گفتگوی مراقبت',
    'notification.symptom.subject': 'بررسی علائم',
    'refill.status.PENDING': 'در انتظار بررسی',
    'refill.status.APPROVED': 'تأییدشده',
    'refill.status.REJECTED': 'ردشده',
    'refill.status.FULFILLED': 'تحویل‌شده',
    'verification.approved.subject': 'تأییدیه صادر شد',
    'verification.approved.body': 'حساب حرفه‌ای «{{name}}» تأیید شد.',
    'verification.rejected.subject': 'درخواست تأیید رد شد',
    'verification.rejected.body':
      'حساب حرفه‌ای «{{name}}» رد شد. دلیل: {{note}}',
    'pharmacy.invite.accepted.subject': 'دعوت همکاری پذیرفته شد',
    'pharmacy.invite.accepted.body':
      '{{email}} دعوت همکاری در سازمان شما را پذیرفت.',
    'invite.staff.email.subject': 'YARA Operations Platform — دعوت‌نامه همکاری',
    'invite.staff.email.body':
      'حساب کاری شما ساخته شد. نقش: {{role}}. رمز عبور اولیه توسط مدیر سیستم برای شما ارسال شده و باید در اولین ورود تغییر کند.',
    'invite.staff.welcome.subject': 'به YARA خوش آمدید',
    'invite.staff.welcome.body':
      'حساب کاری شما ساخته شد. رمز عبور اولیه باید در اولین ورود تغییر کند.',
    'auth.password_reset.email.subject': 'YARA — بازنشانی رمز عبور',
    'auth.password_reset.email.body':
      'یک مدیر درخواست بازنشانی رمز عبور این حساب را ثبت کرد. کد یک‌بارمصرف (۶۰ دقیقه): {{code}} اگر این درخواست را نمی‌شناسید، وارد حساب نشوید و با پشتیبانی تماس بگیرید.',
    'auth.password_reset.email.link': 'صفحهٔ بازنشانی: {{code}}',
    'auth.password_reset.notice.subject': 'درخواست بازنشانی رمز عبور',
    'auth.password_reset.notice.body':
      'یک مدیر درخواست بازنشانی رمز عبور این حساب را ثبت کرد. کد بازنشانی فقط از کانال ایمیل ارسال می‌شود و در این اعلان نیست.',
    'invite.member.email.subject': 'YARA — دعوت‌نامه همکاری',
    'invite.member.email.body':
      'شما به عنوان {{role}} به «{{org}}» اضافه شدید.',
    'invite.member.notification.subject': 'به سازمان جدید شما اضافه شدید',
    'invite.member.notification.body':
      'شما به عنوان {{role}} به سازمان «{{org}}» اضافه شدید.',
    'notification.medication.redacted_with_id': 'داروی #{{id}}',
    'share.note.single_use':
      'این کد یک‌بارمصرف بود و پس از این مشاهده باطل شده است. برای ادامهٔ مشاهدهٔ داده‌ها باید کد تازه‌ای ساخته شود.',
    'share.note.readonly':
      'داده‌ها فقط‌خواندنی هستند و دسترسی تا انقضای کد معتبر است.',
    'refill.status.subject': 'وضعیت درخواست تمدید دارو',
    'invite.pharmacy.staff.subject': 'دعوت به همکاری در {{org}}',
    'invite.pharmacy.staff.body':
      'برای پذیرش دعوت، توکن زیر را در پنل داروخانه وارد کنید:\n{{token}}',
    'common.fallback.user': 'کاربر',
    'common.fallback.patient': 'بیمار',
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
    'notification.default.body':
      'You have a new message. Open the app to view it.',
    'notification.reminder.subject': 'Reminder',
    'notification.reminder.body':
      'A reminder was created for you. Open the app to view it.',
    'notification.medication.redacted': 'medication',
    'notification.reminder.push.subject': 'Health reminder',
    'notification.reminder.push.body': 'One of your reminders is now due.',
    'notification.refill.status.body':
      'Your refill request moved from {{from}} to {{to}}.',
    'notification.support.subject.medication': 'Medication',
    'notification.support.subject.care': 'Care conversation',
    'notification.symptom.subject': 'Symptom check-in',
    'refill.status.PENDING': 'pending review',
    'refill.status.APPROVED': 'approved',
    'refill.status.REJECTED': 'rejected',
    'refill.status.FULFILLED': 'fulfilled',
    'verification.approved.subject': 'Verification approved',
    'verification.approved.body':
      'The professional account "{{name}}" has been verified.',
    'verification.rejected.subject': 'Verification rejected',
    'verification.rejected.body':
      'The professional account "{{name}}" was rejected. Reason: {{note}}',
    'pharmacy.invite.accepted.subject': 'Collaboration invite accepted',
    'pharmacy.invite.accepted.body':
      '{{email}} accepted your organization invite.',
    'invite.staff.email.subject': 'YARA Operations Platform — staff invitation',
    'invite.staff.email.body':
      'Your staff account was created. Role: {{role}}. An initial password was sent to you by the administrator and must be changed at first sign-in.',
    'invite.staff.welcome.subject': 'Welcome to YARA',
    'invite.staff.welcome.body':
      'Your staff account was created. The initial password must be changed at first sign-in.',
    'auth.password_reset.email.subject': 'YARA — password reset',
    'auth.password_reset.email.body':
      'An administrator requested a password reset for this account. Single-use code (60 minutes): {{code}} If you did not expect this, do not sign in and contact support.',
    'auth.password_reset.email.link': 'Reset page: {{code}}',
    'auth.password_reset.notice.subject': 'Password reset requested',
    'auth.password_reset.notice.body':
      'An administrator requested a password reset for this account. The reset code is sent only by email and is not included in this notice.',
    'invite.member.email.subject': 'YARA — collaboration invitation',
    'invite.member.email.body': 'You were added to "{{org}}" as {{role}}.',
    'invite.member.notification.subject':
      'You were added to a new organization',
    'invite.member.notification.body':
      'You were added to the organization "{{org}}" as {{role}}.',
    'notification.medication.redacted_with_id': 'Medication #{{id}}',
    'share.note.single_use':
      'This code was single-use and has now been consumed. Create a new code to keep viewing the data.',
    'share.note.readonly':
      'The data is read-only and access stays valid until the code expires.',
    'refill.status.subject': 'Your refill request status',
    'invite.pharmacy.staff.subject': 'Invitation to join {{org}}',
    'invite.pharmacy.staff.body':
      'To accept the invitation, enter the following token in the pharmacy panel:\n{{token}}',
    'common.fallback.user': 'User',
    'common.fallback.patient': 'Patient',
  },
};

/**
 * Every stable message code the backend may put into `message`/detail fields
 * instead of human-readable text. Clients translate these at ONE central
 * boundary; the backend never rewords them (OPS-101).
 */
export const MESSAGE_CODES = [
  // DTO validation (envelope details.validation_errors[].message)
  'AUTH.PHONE_REQUIRED',
  'AUTH.PHONE_E164_FORMAT',
  'AUTH.PASSWORD_REQUIRED',
  'AUTH.PASSWORD_MIN_LENGTH',
  'AUTH.PASSWORD_UPPERCASE_REQUIRED',
  'AUTH.PASSWORD_LOWERCASE_REQUIRED',
  'AUTH.PASSWORD_DIGIT_REQUIRED',
  'AUTH.PASSWORD_SPECIAL_REQUIRED',
  'AUTH.REFRESH_TOKEN_REQUIRED',
  'AUTH.VERIFY_TOKEN_REQUIRED',
  'AUTH.ROLE_NOT_ALLOWED',
  'AUTH.STATUS_NOT_ALLOWED',
  'ORGANIZATION.KIND_NOT_ALLOWED',
  'ORGANIZATION.NAME_REQUIRED',
  'ORGANIZATION.ROLE_REQUIRED',
  'PHARMACY.INVITE_EMAIL_INVALID',
  // domain exceptions (envelope message)
  'SHARE.CODE_INVALID',
  'SHARE.CODE_MALFORMED',
  'SHARE.CODE_EXPIRED',
  'SHARE.CODE_REVOKED',
  'SHARE.CODE_EXHAUSTED',
  'SHARE.CODE_LOCKED',
  'SHARE.CODE_RECIPIENT_MISMATCH',
  'SHARE.SCOPE_DENIED',
  'EXPORT.MONTH_ALREADY_IN_PROGRESS',
  'EXPORT.FUTURE_MONTH_FORBIDDEN',
  // OPS-102 analytics query contract
  'ANALYTICS.WORKSPACE_NOT_ALLOWED',
  'ANALYTICS.FROM_INVALID',
  'ANALYTICS.TO_INVALID',
  'ANALYTICS.RANGE_ORDER_INVALID',
  'ANALYTICS.RANGE_TOO_LONG',
] as const;

export type MessageCode = (typeof MESSAGE_CODES)[number];

/** Every catalog key — tests and tooling iterate this; never hard-code lists. */
export const ALL_MESSAGE_KEYS = Object.keys(MESSAGES.fa) as MessageKey[];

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
  const template = MESSAGES[language][key] ?? MESSAGES[FALLBACK_LANGUAGE][key];
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : '',
  );
}
