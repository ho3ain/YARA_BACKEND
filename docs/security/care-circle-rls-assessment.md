# Care Circle — RLS Assessment

## ۱. نقش اجرایی

| مورد | مقدار در محیط تست | الزام تولید |
|---|---|---|
| نقش seed/migration | `yara_test` (superuser در محیط محلی) | نقش مهاجرت جدا، فقط در پنجرهٔ deploy |
| نقش runtime آزمون‌شده | `yara_runtime` با `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` | همین مشخصات، بدون مالکیت جدول |
| مالک جدول‌های measurement | `yara_test` | مالک باید نقش migration باشد، نه runtime |
| `pg_has_role(runtime, owner, 'USAGE')` | `false` | باید `false` بماند |
| `rolbypassrls` | `false` | باید `false` بماند |

شاهد: `docs/audit/evidence/master-security-2026-11-04/rls-runtime-role.log` و `test-roles.txt`.

## ۲. پالیسی‌ها

`src/migrations/1799400000000-CanonicalMeasurementRls.ts` روی `measurement.records` و `measurement.record_components`:

| Policy | فعل | قاعدهٔ خلاصه |
|---|---|---|
| `measurement_patient_all_v3` | ALL | فقط بیمار مالک رکورد (`patients.user_id = app.user_id`) |
| `measurement_caregiver_read_v3` | SELECT | Connection فعال/غیرمنقضی/غیرلغوشده + consent `granted` با `policy_version='v1.1'` + مجوز `view_measurements|log_measurements|manage_measurement_plan|edit_measurements` در هم Connection و هم snapshot |
| `measurement_caregiver_insert_v3` | INSERT | `recorded_by_user_id = app.user_id` + شرایط بالا با مجوز نوشتن |
| `measurement_component_read_v3` | SELECT | فقط از طریق رکورد قابل‌مشاهده |
| `measurement_component_patient_write_v3` | ALL | بیمار مالک از طریق رکورد |
| `measurement_component_caregiver_insert_v3` | INSERT | نویسنده = actor و رکورد مجاز |

`FORCE ROW LEVEL SECURITY` روی هر دو جدول فعال شد (در محیط تست، `RLS forced=true` در لاگ initializer).

## ۳. راهبرد Context

- مقدار از `set_config('app.user_id', $1, true)` و فقط از `request.user.user_id` (JWT verified) نوشته می‌شود؛ هیچ ورودی کلاینت به context نمی‌رسد.
- نبود context ⇒ `NULLIF(current_setting(...), '')::uuid = NULL` ⇒ هیچ ردیفی مجاز نیست (**fail-closed**).
- **مشکل باز RLS-CTX-01:** فراخوانی در `DbContextMiddleware` و در autocommit رخ می‌دهد؛ بنابراین context به transaction ای که کوئری‌های همان درخواست در آن اجرا می‌شوند گره نمی‌خورد.

## ۴. شواهد اجرایی (نقش غیرمالک + PostgreSQL واقعی)

`test/rls-runtime-role.e2e-spec.ts` — ۶/۶ PASS:

1. boot برنامه با `yara_runtime` موفق است (قبلاً `must be owner of table records`).
2. بیمار A فقط رکورد خودش را می‌بیند؛ رکورد B حتی با id مستقیم دیده نمی‌شود.
3. بدون context هیچ ردیفی برنمی‌گردد.
4. نوشتن با `patient_id` بیمار دیگر یا `recorded_by_user_id` جعلی با خطای RLS رد می‌شود.
5. caregiver فقط با Connection فعال + consent + مجوز می‌بیند؛ revoke و withdrawal فوراً صفر رکورد می‌دهد.
6. کوئری pool بدون context تازه، صفر ردیف برمی‌گرداند (`[rls] pooled rows without fresh context: 0`).

سنجهٔ صریح HTTP: `[rls] own rows visible over HTTP with runtime role: 0` — یعنی با نقش runtime، خواندن مشروع هم صفر است؛ این **اثبات ایزوله‌سازی HTTP نیست** و به‌عنوان OPEN گزارش می‌شود.

## ۵. دفاع چندلایه

`Application Authorization + Database RLS` هر دو باید مستقل برقرار باشند:
- لایهٔ اپلیکیشن: `PatientAccessService` + permission enum (۳۰). در تست‌های HTTP، دسترسی cross-subject با 403/404 رد می‌شود حتی وقتی RLS صفر رکورد برمی‌گرداند.
- لایهٔ DB: در transaction با context صحیح، پالیسی‌ها درست عمل می‌کنند.

## ۶. شکاف‌ها و توصیه

| ID | شکاف | اثر | توصیه |
|---|---|---|---|
| RLS-CTX-01 | Context به transaction گره نخورده | HTTP با نقش runtime دادهٔ مشروع را نمی‌دهد؛ اعتماد به context در آینده خطرناک | اجرای هر read/write حساس در transaction واحد با `set_config(..., true)` روی همان QueryRunner (AsyncLocalStorage + interceptor/guard)؛ یا view امن با `security_invoker` |
| RLS-COV-01 | RLS فقط روی measurement | جداول دارو/گزارش/اعلان بدون لایهٔ DB | migration جداگانه و تست نقش غیرمالک برای هر جدول |
| RLS-ROLE-01 | در محیط محلی نقش مالک superuser است | تست‌های مالک، RLS را bypass می‌کنند | CI جداگانه با نقش runtime (همان suite این مأموریت) |
| RLS-BOOT-01 | DDL در startup | نیاز به مالکیت در boot | **اصلاح‌شده**: فقط verify/fail-closed؛ DDL در migration |

## ۷. نتیجه

- صحت **پالیسی‌ها** در لایهٔ DB: **PASS** (نقش غیرمالک، ۶ تست).
- جداسازی **HTTP** با RLS: **NOT VERIFIED / OPEN** (RLS-CTX-01).
- ادعای «RLS آماده تولید» مجاز نیست.
