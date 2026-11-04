# رضایت و آمادگی migration

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`** · هیچ migration روی داده واقعی اجرا نشده است.

## رابطه و رضایت

`Connection` مرجع رابطهٔ caregiver است و `PatientCaregiver` فقط projection سازگاری است. هر consent به relationship، subject user، actor user، revision، نسخه policy و snapshot مجوز وصل است. برای دسترسی caregiver، هم مجوزهای Connection فعلی و هم snapshot consent و نسخه جاری لازم‌اند. withdrawal، revoke و re-add با رضایت قبلی قابل دورزدن نیستند. GET/PUT/DELETE رضایت مربوط به patient subject احراز‌شده هستند. بیمار بدون حساب معتبر و نماینده/guardian بدون سیاست مورد تأیید، fail-closed است؛ این یک راه‌حل حقوقی نیست.

## مهاجرت‌های اضافه و اثر

- `1799300000000-AddConnectionRevision`: revision/lifecycle برای canonical relationship؛ جزئیات دقیق را از فایل migration بخوانید.
- `1799300000001-AddIntakeProvenance`: فیلدهای `source_type` و `synced_at` را اضافه می‌کند؛ مقدار legacy نامعلوم null می‌ماند. down این فیلدها را حذف می‌کند و با دادهٔ جدید **از دست‌رفتن provenance** رخ می‌دهد؛ rollback خودکار/بی‌برنامه مجاز نیست.
- `1799300000002-RelationshipConsentAndLegacyBridge`: duplicate فعال را به‌جای انتخاب برنده fail می‌کند؛ orphanهای legacy فعال را bridge می‌کند؛ revoked را زنده نمی‌کند و consent جعل نمی‌کند. down در صورت وجود هر evidence رضایت صریحاً شکست می‌خورد؛ Connectionهای bridgeشده را حذف نمی‌کند.
- `1799400000000-CanonicalMeasurementRls`: policyهای قدیمی مبتنی بر projection را با policyهای مبتنی بر Connection/consent جایگزین می‌کند. down عمداً grant caregiver را حذف و fail-closed می‌ماند؛ policy قدیمی ناایمن را بازنمی‌گرداند.

## آزمون‌های آزمایشی

- `test/care-circle-legacy-migration.e2e-spec.ts`: سه آزمون PostgreSQL، شامل duplicate و rollback اتمیک، bridge بدون جعل consent/احیای revoke، و refusal rollback با consent جدید.
- `test/migration-baseline.e2e-spec.ts`: زنجیره از DB خالی، schema و مجموعه migration، اجرای مجدد و boot برنامه با `DB_SYNCHRONIZE=false`؛ نتیجهٔ نهایی و تعداد واقعی در [گزارش تست](CARE-CIRCLE-TEST-EXECUTION-REPORT.md).
- یک تمرین `pg_dump --format=custom --no-owner --no-acl` و `pg_restore --exit-on-error` فقط روی دو DB محلی disposable با یک Connection، یک consent جدید و دادهٔ ساختگی انجام شد. شمارش و hash ردیف‌های Connection، consent، ۶۳ migration و ۶ policy measurement برابر بود؛ [خلاصهٔ شواهد](evidence/backup-restore-summary.txt). این آزمون بازیابی backup تولید، role/ACL، رمزگذاری، RPO/RTO، تمام جداول یا rollback با ترافیک واقعی نیست.

## پیش‌شرط rollout بعدی، نه دستور اجرا

تصمیم حقوقی و متن رضایت؛ شمارش و تعیین تکلیف duplicate/orphan و subject بی‌حساب؛ مطالعهٔ compatibility همه consumerها و backfill بدون جعل؛ backup/restore رمزگذاری‌شده با role/ACL و rehearsal روی نسخهٔ مجازِ غیرتولیدی؛ expand/bridge و rollout مرحله‌ای؛ reconciliation reminderهای تاریخی؛ طرح برگشت که از دست‌رفتن provenance و consent را ممنوع کند؛ پایش و تأیید مستقل امنیت. RLS در HTTP تا حل context نقش DB/transaction قابل اتکا نیست. هیچ‌یک از این مراحل در محیط واقعی توسط این مأموریت اجرا نشده است.
