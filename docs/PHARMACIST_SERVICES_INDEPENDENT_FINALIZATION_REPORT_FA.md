# گزارش نهایی «Independent Backend Finalization Mission» — خدمات داروساز

**تاریخ:** ۶ نوامبر ۲۰۲۶  
**ریپو:** `YARA_BACKEND` — `main@939785de27122f147a2abf1f0eff48380f563a9f`  
**حکم نهایی:** **NOT READY** — هیچ «Production Ready» اعلام نشد.

## ۱. خلاصهٔ اجرا

تمام Workstream های مستقل از تصمیم مالک (A تا N) بدون Commit، Push، Merge، Deploy،
Migration روی Staging/Production، انتخاب وندور، ساخت/ذخیرهٔ credential، جعل تصمیم
محصولی/حقوقی/مالی/پزشکی، حذف یا تضعیف تست، و بدون پرسیدن سؤال جدید از مالک محصول،
پیادهسازی، تست، مستند و Evidence شد. تغییرات همچنان در Working Tree باقیماندهاند؛
هیچ `reset`/`clean` مخربی انجام نشد.

وضعیت قبل از مأموریت: ۵ فایل tracked تغییرکرده + ۸۶ فایل Uncommitted از
Sprint 1/Hardening دوم؛ Baseline معتبر `tsc`/`build`/OpenAPI/Jest و runtime محلی.

## ۲. ممیزی و ماتریس اجرا

- `qa/independent-execution-matrix.json`: تفکیک «تاییدشده در کد»، «تاییدشده با تست
  اجرایی»، «تاییدشده روی PostgreSQL محلی»، «مستند ولی غیرقابلاجرا»، «نیازمند تصمیم» و
  «قابل اجرای مستقل». در نسخهٔ نهایی، `partially_implemented` خالی است و وضعیت تککتک
  A–N ثبت شده است.
- `qa/independent-finalization-evidence.json`: Evidence ماشینی نهایی، بدون secret،
  همراه baseline/final counts و محدودیتها.
- `qa/pharmacist-services-runtime-evidence.json`: Evidence بهروزشدهٔ PostgreSQL 17.11.

## ۳. Workstream های A–N

| WS  | نتیجه                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | **D-10 دسترسی به Health Record اکنون technically enforceable است.** هیچ Health Record API، Entity، Repository، جدول، permission، مسیر RLS، worker، payment، conversation یا case اضافه نشد. مسیرهای صریح، purpose/scope رضایت و الگوهای Outbox توسط `CapabilityGuardService`/`HealthRecordBoundaryService` deny و در `capability_denials` audit میشوند. ۱۳ تست رگرسیون مرزی سبز است.                                                                                                                                              |
| B   | **D-14** شامل Medication Review، Real-time/WebSocket، Voice، Video و Subscription با Capability Guard سمت سرور default-deny، پاسخ پایدار 501، Audit و OpenAPI صادقانه مسدود شد. هیچ feature flag مخفی/فعالی ساخته نشد.                                                                                                                                                                                                                                                                                                            |
| C   | `safeMetadata` تقویت شد: PHI/token/secret/password/body/raw/message/health/record/… و مقادیر بلند/JWTمانند از log، audit metadata، metric key و error category حذف یا redact میشوند. `StructuredLogService` دستهبندی خطا، correlation/trace/case/worker و bounded-cardinality متریکها را فراهم میکند. تستهای منفی IDOR/BOLA/cross-patient/cross-provider/refund/policy/consent/attachment و بررسی عدم نشت secrets در فایلهای جدید اضافه شد.                                                                                       |
| D   | `PaymentGatewayReadinessService` در Production با adapter تست/تنظیم نشده یا نبود verifyCallback امضا، boot را fail-closed میکند. State Machine، Ledger append-only، Callback replay/conflict/concurrent، Reconciliation و Refund idempotency توسط تستهای موجود/جدید پوشش ماند. هیچ PSP،credential، امضا، Settlement A/B، Refund Policy یا مبلغی انتخاب نشد. `PROVIDER_ACCEPTED ≠ DELIVERED` حفظ شد.                                                                                                                               |
| E   | `AttachmentCryptoService` با HKDF دو subkey مستقل از `MEDICAL_DATA_KEY` برای AES-256-GCM فایل و HMAC توکن میسازد. نسخهٔ `v2` برای آپلود/توکن جدید؛ `v1` فقط خواندن backward-compatible دارد. `MalwareScannerContractService` هشت وضعیت clean/infected/unsupported/timeout/unavailable/invalid_response/authentication_failure/internal_error را نرمال میکند؛ clean بدون digest و هر نتیجهٔ غیر clean fail-closed است. Clean-only download، quarantine، stale lease و جداسازی/نسخهداری کلید تست شد. هیچ Scanner vendor انتخاب نشد. |
| F   | Policy validation شکل/type/effective-date، expired offer، duplicate/concurrent accept، retry/crash، policy change during case، cancellation during SLA، no eligible provider، rejection، timeout و fail-closed بدون اختراع مقادیر SLA پوشش داده شد.                                                                                                                                                                                                                                                                               |
| G   | `approval_status` جداگانه برای محصول/حقوقی، `ApprovalGuardService`، schema/type/effective-date validation، version uniqueness، activation/deactivation، snapshot/hash تکرارپذیر، concurrent activation، reject invalid/expired policy و audit اضافه شد. هیچ `product_approved`/`legal_approved` توسط کد اپلیکیشن نوشته نشد.                                                                                                                                                                                                       |
| H   | `ConsentBoundaryService` عدم استنباط رضایت از Case/Payment/Assignment، استقلال purpose/scope، revocation/expiration، تغییرات همزمان، immutable events، unauthorized grant، worker bypass denial و legal config missing fail-closed را اعمال میکند. هیچ متن/scope/retention/guardian حقوقی اختراع نشد.                                                                                                                                                                                                                             |
| I   | Outbox transactional، uniqueness، `event_seq`، attempts، retry، DLQ، lease/crash، duplicate delivery، template version resolution و خطای صادقانهٔ `NOTIFICATION_TEMPLATE_NOT_APPROVED` بهصورت failed/retryable پوشش داده شد. هیچ اعلان جعلی، PHI در صف، یا وعدهٔ پاسخ فوری ساخته نشد.                                                                                                                                                                                                                                             |
| J   | محورهای liveness، technical health، dependency health، operational readiness و release readiness جدا شدند. ۹ Runbook بدون انتخاب Stack، threshold یا on-call اضافه شد؛ موارد D-12 صریحاً «awaiting approval» ماندند. متریکها bounded-cardinality و ردیف `capability.denied` auditپذیر است.                                                                                                                                                                                                                                        |
| K   | Migration additive جدید `1799900002002-PharmacistIndependentHardening.ts` ساخته شد: approval separation، event_seq، outbox lease، crypto_version و جدول `capability_denials` با RLS/POLICY/FORCED RLS. Fresh/legacy/idempotent/rollback/failure injection و RLS/concurrency/pool/savepoint روی PostgreSQL محلی دوباره Pass شد. Migration روی Staging/Production انجام نشد.                                                                                                                                                        |
| L   | OpenAPI اکنون **۴۰۵ path** دارد؛ `openapi:check` = ۰ error، ۰ Undocumented، ۰ Method mismatch، ۳۰۰ warning (شامل warningهای سبکی قدیمی). Diff علیه `HEAD@939785d` = **۰ Breaking / ۹۳ Addition** (۹۵ تغییر غیرشکننده شامل ۲ tag). مسیرهای 501 و محورهای admin صادقانه مستند شدند؛ DTO validation و frontend-visible error codes تست شد.                                                                                                                                                                                           |
| M   | تمام Quality Gateهای واقعی اجرا شد؛ Baseline/Final counts، Skipها، خطاهای pre-existing ESLint و تمیزی فایلهای تغییریافتهگزارش شد. هیچ تستی حذف/skip/mock/تضعیف نشد و Mock جای Runtime اعلام نشد.                                                                                                                                                                                                                                                                                                                                  |
| N   | `DECISION_REGISTER` و `RELEASE_READINESS` با وضعیت دقیق بهروز شدند؛ unresolved items حذف نشدند؛ محورها جداگزارش شدند.                                                                                                                                                                                                                                                                                                                                                                                                             |

## ۴. Quality Gateهای نهایی

| Gate                           | نتیجه                                                                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx tsc --noEmit`             | **PASS**                                                                                                                                                   |
| `npm run build`                | **PASS**                                                                                                                                                   |
| `npm run openapi:check`        | **PASS** — ۴۰۵ path، ۰ error، ۰ Undocumented، ۰ Method mismatch، ۳۰۰ warning                                                                               |
| `openapi-diff --baseline HEAD` | **PASS** — ۰ Breaking / ۹۳ Addition                                                                                                                        |
| `npx jest --runInBand`         | **PASS** — ۲۲۶ suite Pass / ۵ Skip (۲۳۱ کل)؛ **۱۷۸۹ تست Pass / ۱۶ Skip / ۰ Fail** (۱۸۰۵ کل)                                                                |
| PostgreSQL 17.11 Runtime       | **PASS** — ۷۲ Migration، ۳۵ جدول، **۳۵/۳۵ FORCE RLS**، ۷۸ FK، ۵۲ CHECK، ۶۱ Unique/Primary، ۱۰۹ Index، ۱۴ ستون additive، `capability_denials` با FORCED RLS |
| Prettier فایلهای تغییریافته    | **PASS**                                                                                                                                                   |
| ESLint فایلهای تغییریافته      | **PASS**                                                                                                                                                   |
| ESLint کل ریپو                 | **FAIL / ۷۴۱۵ خطای pre-existing + ۳۴۹ warning** — بهعنوان Passگزارش نشد                                                                                    |

Baseline معتبر قبل از مأموریت: ۲۲۴ suite Pass / ۵ Skip، ۱۷۶۲ تست Pass / ۱۶ Skip،
OpenAPI ۳۸۵ path، Runtime ۷۱ Migration / ۳۴ جدول. افزایش تستها ناشی از اضافهشدن
`scope-boundary.spec.ts`، `independent-hardening.spec.ts` و سختگیرانهتر شدن تست
قدیمی token جعلی است؛ هیچ تستی حذف یا تضعیف نشد.

## ۵. امنیت، حریم خصوصی و محدودیتها

- D-10/D-14 صرفاً **ازنظر فنی مسدود** شدهاند؛ معنای «تایید محصولی برای آینده» ندارند.
- هیچ Gateway/Scanner/Template/Monitoring Stack/On-call/Threshold/Staging/Production
  _real_ پیکربندی نشد.
- هیچ price/currency/commission/tax/rounding، SLA value، Refund Policy، متن ایمنی/ارجاع،
  Consent wording/purpose/retention، Settlement A/B، یا تصمیم انتشار جعل نشد.
- **D-06 صریحاً توسط ایجنت A/B انتخاب نشد.**
- روی خطا ⇒ deny + audit؛ no simulated success؛ no unapproved health-record access؛
  no quarantined/unscanned download؛ no fabricated notification؛ no raw PHI/token/secret/body
  در log/metric/error/trace/queue.
- PostgreSQL superuser بهطور ذاتی RLS را دور میزند؛ تست ایزولاسیون با نقش
  `NOBYPASSRLS` انجام شد.
- Evidence محلی، script-owned و بدون secret است؛ یک کلید تستی مصنوعی فقط در حافظهٔ تست
  استفاده شد و در مخزن ذخیره نشد.

## ۶. تصمیمات باقیمانده مالک / زیرساخت

همچنان نیازمند تصمیم یا زیرساخت خارجی: **D-01, D-02, D-03, D-04, D-05, D-06, D-07,
D-08, D-09, D-11, D-12, D-13**. در این مأموریت هیچ پرسشنامهای دوباره از مالک پرسیده
نشد و هیچکدام از این موارد حذف یا تایید نشدند.

## ۷. Release Readiness

| محور                       | وضعیت                         |
| -------------------------- | ----------------------------- |
| Backend Core               | `COMPLETE / VERIFIED LOCALLY` |
| Local Runtime              | `VERIFIED LOCALLY`            |
| Security Review            | `READY FOR SECURITY REVIEW`   |
| Frontend Development Ready | بله                           |
| Full Integration           | خیر                           |
| Staging                    | `NOT AUTHORIZED`              |
| Production                 | `NOT AUTHORIZED`              |

**حکم نهایی: NOT READY.** امنترین و کاملترین نسخهٔ محلیِ قبل از پاسخهای مالک آماده
است، ولی Production Ready بههیچوجه اعلام نشد.

## ۸. فایلهای کلیدی

- `qa/independent-finalization-evidence.json`
- `qa/independent-execution-matrix.json`
- `qa/pharmacist-services-runtime-evidence.json`
- `docs/PHARMACIST_SERVICES_DECISION_REGISTER.md`
- `docs/PHARMACIST_SERVICES_RELEASE_READINESS.md`
- `docs/PHARMACIST_SERVICES_OPERATIONS_RUNBOOK.md`
- `docs/PHARMACIST_SERVICES_TEST_REPORT.md`
- `openapi/openapi-v1.yaml`
- `src/migrations/1799900002002-PharmacistIndependentHardening.ts`
- `src/modules/service-case/services/capability-guard.service.ts`
- `src/modules/service-case/services/attachment-crypto.service.ts`
- `src/modules/service-case/services/operational-readiness.service.ts`

**یادآوری قدیمی:** توکن کلاسیک GitHub که پیشتر افشا شده بود همچنان باید revoke شود؛
هرگز در خروجی، report یا کانفیگ git چاپ/ذخیره نشد.

## ۹. بازبینی مجدد پیش از پاسخهای مالک (۷ نوامبر ۲۰۲۶)

بهدرخواست مالک، تمام Gateها دوباره از روی کد و محیط واقعی اجرا شد (نه نقلقول از
گزارش ۶ نوامبر): `tsc`، `build`، `openapi:check` (۴۰۵/۴۰۵، ۰ error)، `openapi-diff`
(۰ Breaking / ۹۵ Non-breaking)، `jest --runInBand` (۲۲۶ suite / ۱۷۸۹ تست / ۰ Fail)،
PostgreSQL 17.11 تازهنصبشده (۷۲ Migration / ۳۵ جدول / ۳۵ FORCE RLS)، Prettier
و ESLint فایلهای مأموریت. نتیجه: هسته `COMPLETE / VERIFIED LOCALLY` تأیید شد.

دو نقص در همین بازبینی کشف و رفع شد: **(۱)** تست `assignment.spec.ts` وابسته به
روز واقعی تقویم بود (پنجرهٔ Availability از `NOW=2026-11-06`، ولی `manualAssign`
از `new Date()` ⇒ امروز `OUTSIDE_AVAILABILITY`)؛ با `useFakeTimers` +
`setSystemTime(NOW)` قطعی شد، بدون حذف/تضعیف هیچ تست یا Assertion. **(۲)** چهار
کاراکتر چینی در متن فارسی همین گزارش اصلاح شد. Jest کامل پس از اصلاح دوباره
**۱۷۸۹ Pass / ۰ Fail** شد.

محدودیتهای صادقانه پابرجا: ESLint کل ریپو همچنان **۷۴۱۵ خطا / ۳۴۹ warning
ازپیشموجود** و Fail است؛ ۵ suite / ۱۶ تست Skip ازپیشموجوداند؛ ۳۰۰ warning سبکی
OpenAPI؛ هیچ Integration واقعی/Staging/Production/وندور/مقدار محصولی وجود ندارد.
هیچ Commit/Push/Deploy یا پرسش تازهای انجام نشد. جزئیات و فهرست دقیق پاسخهای
موردانتظار: `docs/PHARMACIST_SERVICES_PRE_DECISION_VERIFICATION_FA.md`.

**حکم همچنان: NOT READY.**
