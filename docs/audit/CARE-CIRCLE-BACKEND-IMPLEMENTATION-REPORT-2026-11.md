# گزارش پیاده‌سازی Care Circle

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**مخزن:** `YARA_BACKEND`
**وضعیت: `BACKEND FOUNDATION INCOMPLETE`**

## تغییرات اجرایی

1. `PatientAccessService` هویت subject/account/profile، Connection جاری، revocation/expiry، permission و consent version/snapshot را بررسی می‌کند؛ legacy دیگر fallback authorization نیست. تابع قفل تراکنشی برای عملیات منتخب اضافه شد.
2. مجوزهای هم‌حوزه و legacy به‌صورت محدود در `caregiver-permission.enum.ts` تنظیم و برای همه جفت‌های مجوز آزمون شدند. Mood و Symptoms، گزارش، adherence و دریافت اعلان مستقل‌اند.
3. ماژول `relationship-consents` برای مشاهده، grant و withdrawal هر رابطه با evidence نسخه‌دار و audit تراکنشی اضافه شد. حذف و ایجاد مجدد رابطه، consent قدیمی را احیا نمی‌کند.
4. lifecycle درخواست/پذیرش/تغییر permission/revoke Connection با profile و نقش صحیح، قفل و audit در تراکنش مشترک اصلاح شد. نگهداری legacy projection بخشی از همان تراکنش است.
5. reportهای intake و خلاصه adherence با scope SQL، allowlist query، مجوز مستقل، provenance و read/audit تحت قفل اضافه شدند. intake عملیاتی، adherence projection، audit و idempotency را در یک تراکنش می‌نویسد؛ پاسخ adherence برای actor فاقد `view_adherence` پنهان می‌شود.
6. measurement record، activity log و symptom/mood log پیش از write/replay مجوز و consent را زیر قفل بررسی می‌کنند و audit ایجاد در همان تراکنش نوشته می‌شود.
7. Notification creator/dispatcher/inbox دریافت‌کننده و دسترسی جاری را بررسی می‌کنند. پیام خارجی مرتبط با بیمار خنثی شده و provider ناموجود موفقیت ساختگی برنمی‌گرداند.
8. CareTask برای مالکیت، assignment، قفل row، تأیید بیمار، audit و idempotency ایجاد تقویت شد. mutationهای دیگر هنوز کلید idempotency سراسری ندارند.
9. `AppModule`, `PatientAccessModule`, `ReportModule` و ثبت entity/migration برای اتصال dependencyها تکمیل شد. وابستگی‌های تست و assertionهای granular با حفظ پوشش اصلاح شدند؛ ماتریس مجوز و E2E جدید نوشته شد.
10. در integration مستقل، خطای واقعی PostgreSQL در `admin-users` برای `ILIKE ... ESCAPE` اصلاح شد. Fixture آزمون staff با نام و تأیید password مطابق DTO تکمیل و انتظار موفقیت به ۲۰۱ محدود شد.

## Migration و داده موجود

- اصلاح migrationهای قبلی intake actor و CareTask؛ اضافه‌شدن `1799300000000` (revision/Connection)، `1799300000001` (intake provenance) و `1799300000002` (consent، unique active و legacy bridge).
- زنجیره کامل ۶۲ migration روی PostgreSQL آزمایشی خالی و migration آخر روی داده legacy ساخته‌شده در DB اختصاصی آزموده شد. تکرار migration، duplicate rollback و جلوگیری rollback تخریبی evidence بررسی شد.
- **هیچ migration روی داده واقعی اجرا نشده است.** برای دیتابیسی که migrationهای قبلی را پیش‌تر اجرا کرده است، صرف تغییر فایل migration قبلی به معنی اجرای مجدد آن نیست؛ تطبیق schema واقعی، duplicateها، backup و rollout رضایت پیش از اجرا الزامی است.
- انتقال همه روابط legacy به Connection، رضایت جدید جعل نمی‌کند؛ روابط migrated بدون consent صریح fail-closed می‌مانند. تأثیر محصولی re-consent و guardian باید تصمیم‌گیری شود.

## تغییرات و رفتارهای مهم سازگاری

- actor ارسالی در بدنه قابل جعل نیست؛ در intake از JWT مشتق می‌شود.
- `view_adherence` مستقل است؛ حتی پاسخ intake برای caregiver بدون این مجوز `adherence_status: null` می‌دهد. برای کلید جدید، replay همان status ذخیره‌شده را با permission جاری بازمی‌گرداند؛ برای کلیدهایی که پیش از این تغییر ذخیره شده‌اند ممکن است این مقدار `null` باشد.
- projection adherence اکنون همراه intake commit می‌شود؛ شکست آن باعث شکست و rollback intake می‌شود، نه موفقیت با projection ناقص. streak و depletion همچنان پس از commit و best-effort هستند.
- read ترکیبی symptom/mood هر دو مجوز را نیاز دارد؛ این سیاست از نشت جلوگیری می‌کند اما برای UI صرفاً mood یا صرفاً symptom کامل نیست.
- اعلان caregiver پس از revoke دیگر در inbox قابل مشاهده نیست؛ برای انواع ناشناختهٔ clinical و follow-up، رفتار fail-closed است.
- `ConnectionSyncValidationService` در کد وجود دارد ولی caller runtime برای آن پیدا نشد. enforceهای واقعی منتخب از `PatientAccessService` می‌آیند، نه از یک validator ظاهری.

## نتایج و محدودیت

آخرین build موفق؛ Jest سراسری ۱۹۹ suite/۱۶۲۰ تست موفق و ۵ suite/۱۶ تست skipped؛ E2E Care Circle `۳۲/۳۲`؛ legacy migration `۳/۳`؛ migration baseline `۵/۵`؛ operations integration `۲۴/۲۴`. typecheck با ۳۶ خطای باقی‌مانده و lint با ۷۳۱۳ error ناموفق‌اند. اجرای یکپارچه E2E گسترده ناتمام ماند؛ در اجرای جداگانه همه ۱۹ suite، چهار suite مرتبط با حوزه‌های دیگر شکست داشتند (جمع دستی ۲۲۳ موفق و ۸ ناموفق). جزئیات، خروجی‌ها و محدودیت هر مورد در [گزارش امنیتی](CARE-CIRCLE-BACKEND-SECURITY-TEST-REPORT-2026-11.md) و [Closure](CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md) ثبت شده است.
