# گزارش اجرای «فریز تصمیمات بخش مشاوره» روی هستهٔ Backend

**تاریخ:** ۷ نوامبر ۲۰۲۶ (Asia/Tehran)
**ریپو:** `YARA_BACKEND` — `main@939785de27122f147a2abf1f0eff48380f563a9f` (بدون Commit/Push)
**منابع:** `uploads/دستورالعمل توسعه قسمت مشاوره .txt` + `uploads/سند تصمیم گیری قسمت مشاوره داروساز و پزشک.txt`
**دامنهٔ تأییدشده:** فقط Backend؛ APP و PANEL طبق دستور شما به مرحلهٔ بعد موکول شدند.
**حکم نهایی:** **NOT READY** (برای Production) — هستهٔ محلی `COMPLETE / VERIFIED LOCALLY`.

---

## ۰. خلاصهٔ اجرایی

تمام تصمیمات فریزشدهٔ سند دوم که **نیاز به پاسخ جدیدی از شما نداشتند**، بهصورت
**Additive** روی همان هستهٔ بکاند پیادهسازی، تست و Evidenceدار شدند. هیچ فایل،
تست، Migration، ردیف Decision Register یا مسیر 501 قبلی حذف/بازنویسی/تضعیف نشد؛
هیچ Commit/Push/Merge/Deploy/Migration روی Staging-Production انجام نشد؛ هیچ مقدار
محصولی/حقوقی/پزشکی/وندوری جعل نشد.

ماژول جدید `consultation-commerce` با **۱۹ جدول اختصاصی، ۱۹/۱۹ FORCE RLS و ۱۹ Policy**،
**۱۰ Policy نسخهدار `owner_frozen`**، **۲۲ مسیر API جدید**، **Migration additive جدید**
و **۲۱ تست جدید** ساخته شد. تمام گیتها دوباره از روی کد و PostgreSQL واقعی محلی اجرا شدند.

| شاخص                                      | قبل                          | بعد                                             |
| ----------------------------------------- | ---------------------------- | ----------------------------------------------- |
| Jest suite                                | ۲۲۶ Pass / ۵ Skip            | **۲۲۹ Pass / ۵ Skip**                           |
| Jest تست                                  | ۱۷۸۹ Pass / ۱۶ Skip / ۰ Fail | **۱۸۱۰ Pass / ۱۶ Skip / ۰ Fail**                |
| OpenAPI                                   | ۴۰۵ مسیر                     | **۴۲۷ مسیر** (۰ Undocumented / ۰ Mismatch)      |
| Diff مقابل HEAD                           | ۰ Breaking / ۹۵ Non-breaking | **۰ Breaking / ۱۲۰ Non-breaking / ۰ Ambiguous** |
| Migration                                 | ۷۲                           | **۷۳**                                          |
| جدول `service_case`/`pharmacist_services` | ۳۵ / ۳۵ FORCE RLS            | ۳۵ / ۳۵ (بدون تغییر)                            |
| جدول `consultation_commerce`              | —                            | **۱۹ / ۱۹ FORCE RLS**                           |
| ردیفهای Working Tree                      | ۳۴                           | **۴۰** (۵ tracked + ۳۵ Untracked)               |

---

## ۱. مرز اجرا و تفسیر تعارضها

شما پاسخ دادید «فعلن در دامنه بکاند قرار داریم… بعد از تکمیل و تست و پوش ابکاند سراغ اپ و پنل برسیم».
من **Commit/Push انجام ندادم** (دستورالعمل §۳/§۲۷ و محدودیت دائمیپیشین صریحاً اجازهٔ صریح میخواهد)؛
«پوش» بهعنوان مرحلهٔ بعدی ثبت شد و در گزارش ابهامات لیست گردید.

همچنین خواستید «تصمیماتی که تعارض دارند رو دقیق بگو». ماتریس کامل در
`docs/CONSULTATION_FREEZE_CONFLICT_MATRIX_FA.md` ارائه شد (۹ تعارض C-01…C-09 با
ارجاع به فایل/خط/تست). پنجرهٔ پرسش بعدی بسته شد؛ بنابراین **تفسیر امن پیشنهادی**
اعمال شد و همهٔ آنها در `docs/CONSULTATION_COMMERCE_OPEN_DECISIONS_FA.md` بهعنوان
موارد نیازمند تأیید نهایی شما لیست شدند:

| ID   | تفسیر امن اعمالشده                                                                                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C-01 | مسیرها/تستهای 501 قدیمی Subscription **دستنخورده** ماندند؛ قابلیت Pro از مسیرهای جدید `consultation-commerce/admin/*` در دسترس است (هیچ تستی حذف/تضعیف نشد). |
| C-02 | تسویه طبق §۶ در لایهٔ جدید پیاده شد؛ `settlement_metadata` قدیمی همچنان «فقط metadata» باقی ماند.                                                            |
| C-03 | موتور بازپرداخت خودکار ساخته شد، ولی پیشفرض `automatic_refunds_enabled=false` ماند و فقط با Policy + تأیید مجدد قابل فعالسازی است.                           |
| C-04 | تقسیم درآمد بهصورت **مبالغ صریح** `provider_share_minor` / `platform_share_minor` در لایهٔ جدید انجام شد؛ `commission_bps` قدیمی دستنخورده ماند.             |
| C-05 | پیشفرض فایلها JPG/JPEG/PNG/PDF شد؛ WebP از پیشفرض خارج ولی در whitelist امن قابلفعالسازی ماند.                                                               |
| C-06 | قطع دسترسی داروساز در وضعیت نهایی Case + نمایشگر امن + منع محتوای پزشکی برای ادمین/پشتیبانی اعمال شد.                                                        |
| C-07 | خدمت پزشک تا تعیین حق الزحمه **غیرفعال/fail-closed** ماند؛ ساختارش اضافه نشد.                                                                                |
| C-08 | مدل «۲ فرصت مادامالعمر غیرپولی» از پایه ساخته شد (هیچ فایل قبلی برای دستکاری وجود نداشت)؛ طرح قدیمی صرفاً Superseded ثبت شد.                                 |
| C-09 | بدون Commit/Push؛ Working Tree حفظ شد.                                                                                                                       |

واحد پول طبق پاسخ صریح شما: **`IRR` / ریال**؛ `۱ تومان = ۱۰ ریال`؛
`۵۰٬۰۰۰ تومان = ۵۰۰٬۰۰۰ ریال`، `۳۵٬۰۰۰ ← ۳۵۰٬۰۰۰`، `۱۵٬۰۰۰ ← ۱۵۰٬۰۰۰`،
`۱۰۰٬۰۰۰ ← ۱٬۰۰۰٬۰۰۰`. مقادیر بهصورت **نسخهٔ Policy اولیه و قابلتغییر از پنل** ثبت
شدند، نه ثابتهادشده در کد.

---

## ۲. وضعیت اولیه (Baseline واقعی، قبل از تغییر این تسک)

- `HEAD = 939785d`؛ ۳۴ ردیف Working Tree (۵ tracked تغییرکرده + ۲۹ Untracked) از مأموریتهای قبل.
- `npx jest --runInBand`: ۲۲۶ suite / ۱۷۸۹ تست Pass، ۵ suite / ۱۶ تست Skip، ۰ Fail.
- `npm run openapi:check`: ۴۰۵ مسیر، ۰ error، ۰ Undocumented، ۰ Method mismatch، ۳۰۰ warning.
- PostgreSQL 17.11 محلی: ۷۲ Migration، ۳۵ جدول، ۳۵/۳۵ FORCE RLS.
- ESLint کل ریپو: ۷۴۱۵ خطا / ۳۴۹ warning ازپیشموجود؛ تستهای Skip ازپیشموجود.
- هستهٔ موجود: `PricingConfig` (فقط `commission_bps`)، `PolicyRegistryService`،
  `FinancialLedgerService`، `CaseWorkflowService`، `CaseAttachmentService`،
  مسیر `subscriptions` با 501 default-deny، ۱۳ تست مرزی D-10/D-14.

---

## ۳. ماتریس «بند سند ← پیادهسازی»

| بند سند                                          | پیادهسازی                                                                                                                                                                                                                                           | محل                                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| §۱ همهٔ قواعد تجاری از پنل + نسخهبندی + Snapshot | ۱۰ Policy نسخهدار (`trial/pricing/pro/wallet/settlement/refund/files/safety/operations/doctor`)، تغییر با دلیل+عامل+تاریخچه، تأیید مجدد برای تغییرات خطرناک، Snapshot غیرقابلتغییر هنگام سفارش                                                      | `services/policy.service.ts`, `entities/commerce.entity.ts`                                |
| §۲ Free Trial                                    | ۲ فرصت مادامالعمر، بیهانقضا، غیرپولی، غیرقابلانتقال، مصرف فقط با انتخاب صریح، حذف دائمی با اولین Pro، شارژ کیف پول حذف نمیکند، تخصیص دستی با مجوز/دلیل/Idempotency، تغییر سهمیه کاربران جدید اثر روی قدیمیها ندارد                                  | `services/trial.service.ts`                                                                |
| §۳ خرید تکی                                      | قیمت شروع ۵۰۰٬۰۰۰ IRR = ۳۵۰٬۰۰۰ داروساز + ۱۵۰٬۰۰۰ YARA، یک سفارش/تیکت مستقل، تأیید سمت سرور فقط از Gateway واقعی، Snapshot قیمت/Policy در لحظهٔ خرید                                                                                                | `services/checkout.service.ts`, `ConsultationOrder`                                        |
| §۴ اشتراک Pro                                    | ۳ پلن ۸/۱۵/۲۰، سهمیه دوره، کسر دقیقاً یک واحد بهازای هر تیکت، عدم انتقال سهمیه، انقضا، عدم پرداخت دوباره، حذف Trial، **قیمت/مدت/نام پلن سوم عمداً تعییننشده**                                                                                       | `services/subscription.service.ts`, `ProPlan`, `UserSubscription`, `QuotaConsumption`      |
| §۵ کیف پول کاربر                                 | چهار موجودی جدا (نقدی، جبرانی، Trial، Pro)؛ Ledger بهعنوان منبع حقیقت؛ بازپرداخت برحسب نوع خرید؛ منع برداشت/انتقال/سود                                                                                                                              | `services/wallet.service.ts`, `services/refund.service.ts`                                 |
| §۶ کیف پول داروساز                               | ۳۵۰٬۰۰۰ IRR فقط با «پاسخ نهایی + Case completed»، یکبار بهازای Case، دورهٔ ۱۴روزه، ۱٬۰۰۰٬۰۰۰ IRR محفوظ، فقط مازاد قابل تسویه، تأیید مالی + شماره پیگیری + کسریکبار، جلوگیری از تسویهٔ دوباره                                                        | `services/settlement.service.ts`, `ProviderEarning`, `SettlementRun`                       |
| §۷ هشدار اقتصادی                                 | `providerReport` هزینهٔ بهازای مشاوره را مستقل از قیمت اشتراک نشان میدهد؛ هیچ قیمت Pro جعل نشد                                                                                                                                                      | همان سرویس                                                                                 |
| §۸ فایلهای پزشکی                                 | پیشفرض JPG/JPEG/PNG/PDF، whitelist امن، گrant نمایش کوتاهمدت و Case-bound، دانلود مستقیم برای داروساز غیرفعال، قطع دسترسی در `completed/cancelled/refunded`، ابطال لینک/نشست قدیمی، منع دسترسی ادمین/پشتیبانی، بدون ادعای جلوگیری مطلق از عکس گرفتن | `services/medical-file.service.ts`, `CaseAttachmentService.authorize()`                    |
| §۹ رضایت/حریم خصوصی                              | دسترسی Case-scoped، هیچ Health Record API/جدول، **هیچ متن حقوقی جعل نشد**، Policy `safety.notice_text_fa = null` تا تأیید حقوقی                                                                                                                     | `constants.ts`, `services/emergency-notice.service.ts`                                     |
| §۱۰ اورژانس                                      | بدون تشخیص/تفکیک/اتصال اورژانسی، بدون وعدهٔ پاسخ فوری؛ ساختار هشدار در مسیر ثبت درخواست، متن دقیق منوط به تأیید حقوقی                                                                                                                               | `EmergencyNoticeService`, `GET /consultation-commerce/emergency-notice`                    |
| §۱۱ مرکز عملیات                                  | Incident با شناسه یکتا، شدت/اثر/مسئول/همبستگی، هشدار خودکار داخلی، تاریخچه اقدامات، علت ریشهای + تست تأیید رفع، جستوجو، MTTR، خطاهای تکرارشونده، وضعیت صادقانهٔ صف/Backup/بازیابی، Log اقدامات ادمین بدون PHI                                       | `services/operations.service.ts`, `OperationsIncident`, `IncidentAction`, `AdminActionLog` |
| §۱۲ ملاحظه حقوقی کیف پول                         | برداشت عادی `Forbidden`، انتقال بین کاربران ممنوع، سود ممنوع، موجودی نقدی/جبرانی جدا، مسیر بازپرداخت الزامی حفظ شد                                                                                                                                  | `WalletService`                                                                            |
| §۱۳ کنترلهای پنل                                 | Endpointهای سیاست/پلن/Trial/Refund/Settlement/Incident/Ops با دلیل، عامل، تاریخچه و تأیید مجدد؛ مدیر نمیتواند فرمت خطرناک را مجاز کند                                                                                                               | `controllers/admin.controller.ts`, `PolicyRegistryService.validate('files')`               |
| §۱۴ قواعد فنی                                    | تراکنش اتمیک، Idempotency Key، Ledger append-only، Snapshot، مصرفیکبار سهمیه، FORCE RLS روی تمام جداول جدید، Hook تکمیل داخل همان Transaction کیس                                                                                                   | `CheckoutService`, `ConsultationCompletionService`, Migration ۲۰۰۳                         |
| §۱۵ موارد باز                                    | بدون مقدار حدسی، fail-closed، لیست جداگانه                                                                                                                                                                                                          | `docs/CONSULTATION_COMMERCE_OPEN_DECISIONS_FA.md`                                          |
| §۱۶ Freeze                                       | ردیفهای `owner_frozen` نسخهٔ ۱ در Migration؛ تغییرات بعدی صرفاً نسخهٔ جدید Policyاند                                                                                                                                                                | Migration `1799900002003`                                                                  |

---

## ۴. فایلها و تغییرات اصلی

**ماژول جدید** `src/modules/consultation-commerce/`:
`constants.ts`، `entities/commerce.entity.ts` (۱۹ Entity)،
`services/` (policy, wallet, trial, subscription, checkout, settlement, refund,
medical-file, operations, emergency-notice, completion, helpers)،
`controllers/` (patient / admin / provider — سه فایل مجزا برای جلوگیری از مسیرهای phantom)،
`dto/commerce.dto.ts`، `testing/commerce-harness.ts`، `consultation-commerce.module.ts`،
۳ فایل `*.spec.ts`.

**Migration additive**: `src/migrations/1799900002003-ConsultationCommerceFreeze.ts`
— `CREATE SCHEMA consultation_commerce`، ۱۹ جدول، Unique/Check/Index،
`ENABLE + FORCE ROW LEVEL SECURITY` و Policy برای تککتک جداول، Seed نسخهٔ ۱
Policyها و ۳ پلن Pro با `price_minor = NULL` / `duration_days = NULL`؛
`down()` فقط همان Schema جدید را حذف میکند.

**یکپارچگی با هسته (بدون شکستن تصمیمات قبل)**:

- `CaseWorkflowService`: **Hook اختیاری** `CASE_COMPLETION_HOOK` (از ماژول `@Global`) داخل همان
  Transaction تکمیل کیس ⇒ ثبت حق الزحمه + ابطال grantهای فایل؛ در تستهای قدیمی چون Hook
  غایب است رفتار دقیقاً قبل باقی میماند.
- `CaseAttachmentService.authorize()`: فراخوانی policy خالص `assertCommerceMedicalFileAccess`
  روی هر `download` ⇒ قطع دسترسی پس از بستهشدن تیکت/منع ادمین/پشتیبانی/منع دانلود مستقیم.
- `PolicyRegistryService.validate('files')`: `allowed_mime_types` فقط از whitelist امن.
- `RlsContextService`: افزودن `consultation-commerce-ops` به Allow-list سرویسها.
- `app.module.ts` / `data-source.ts`: ثبت ماژول و ۱۹ Entity (additive).
- `openapi/openapi-v1.yaml`: +۲۲ مسیر، +۳ tag؛ ۴۲۷/۴۲۷ مستند.

**اسناد/Evidence**: `qa/consultation-commerce-evidence.json`،
`qa/pharmacist-services-runtime-evidence.json` (بازنویسی واقعی)،
`docs/CONSULTATION_FREEZE_CONFLICT_MATRIX_FA.md`،
`docs/CONSULTATION_COMMERCE_OPEN_DECISIONS_FA.md`، همین گزارش،
Addendum به `DECISION_REGISTER` / `RELEASE_READINESS` / `TEST_REPORT` / `API`.

---

## ۵. تستها (همه از نو اجرا شدند)

| دستور                                       | محیط                            | نتیجه دقیق                                                                                                                                                                                                      | Exit |
| ------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `npx tsc --noEmit`                          | Node/TypeScript                 | Pass                                                                                                                                                                                                            | ۰    |
| `npm run build`                             | Nest build                      | Pass                                                                                                                                                                                                            | ۰    |
| `npm run openapi:check`                     | Python + ۴۲۷ مسیر               | ۰ error، ۰ Undocumented، ۰ Method mismatch، ۳۰۰ warning سبکی                                                                                                                                                    | ۰    |
| `openapi-diff --baseline HEAD`              | Git show HEAD                   | `BREAKING 0 / NON-BREAKING 120 / AMBIGUOUS 0`                                                                                                                                                                   | ۰    |
| `npx jest --runInBand`                      | Jest                            | **۲۲۹ suite Pass / ۵ Skip**؛ **۱۸۱۰ تست Pass / ۱۶ Skip / ۰ Fail**                                                                                                                                               | ۰    |
| `npm run test:pharmacist-runtime`           | **PostgreSQL 17.11 واقعی محلی** | ۷۳ Migration؛ ۳۵ جدول/۳۵ FORCE RLS قدیمی؛ **۱۹ جدول/۱۹ FORCE RLS/۱۹ Policy** جدید؛ ۱۰ Policy فریز؛ ۳ پلن تعییننشده؛ Fresh/Legacy/Idempotent/Rollback/Failure-injection/RLS/Concurrency/Savepoint/Pool همگی Pass | ۰    |
| `npx prettier --check`                      | ۱۴۱ فایل تغییریافته             | Pass                                                                                                                                                                                                            | ۰    |
| `npx eslint` فایلهای TS مأموریت             | ۱۱۲ فایل                        | **۰ خطا**                                                                                                                                                                                                       | ۰    |
| `npx eslint "{src,apps,libs,test}/**/*.ts"` | ۱۱۶۱ فایل                       | **Fail: ۷۴۱۵ خطا / ۳۴۹ warning ازپیشموجود** (بدون افزایش نسبت به Baseline؛ به Pass تبدیل نشد)                                                                                                                   | ۱    |
| `npm audit --omit=dev`                      | Production deps                 | ۸ moderate، ۰ high، ۰ critical (ازپیشموجود؛ بدون Upgrade اجباری و بدون مجوز)                                                                                                                                    | ۱    |
| اسکن Secret / کاراکتر CJK                   | اسناد و Evidence                | منفی / ۰ مورد                                                                                                                                                                                                   | ۰    |

**تستهای جدید (۲۱ تست، ۳ suite)** — همگی رفتارهای امنیتی/مالی را با مثبت و منفی پوشش میدهند:

- `commerce-policy.spec.ts`: مقادیر فریز و تبدیل IRR، Snapshot غیرقابلتغییر، تأیید مجدد تغییرات خطرناک،
  fail-closed روی برداشت نقدی/فرمت خطرناک/پزشک بیتعرفه/متن حقوقی/ارز، عدم اثر تغییر سهمیهٔ کاربران جدید بر قدیمیها، Metadata بدون PHI.
- `commerce-entitlements.spec.ts`: دقیقاً ۲ فرصت، منع مصرف خودکار، پزشک fail-closed، شارژ تأییدشده بدون حذف Trial،
  Gateway پیکربندینشده ⇒ Fail، سفارش مستقل + Snapshot قیمت، Idempotency، Rollback اتمیک هنگام کمبود موجودی،
  Pro ⇒ حذف Trial + مصرفیکبار سهمیه + عدم انتقال به دوره بعد، پلن بدون قیمت/مدت قابلفروش نیست، تفکیک موجودیها.
- `commerce-settlement-files-ops.spec.ts`: حق الزحمه فقط با `completed + final answer` و فقطیکبار،
  تسویهٔ ۱۴روزه با ۱۰۰هزار تومان محفوظ و جلوگیری از پرداخت دوباره، بازپرداخت برحسب نوع خرید +
  مسدودبودن خودکار تا فعالسازی، قطع دسترسی فایل/منع ادمین/پشتیبانی/WebP/Grant باطلشده،
  TTL نمایشگر fail-closed، Incident با هشدار/علت ریشهای/تست رفع/MTTR و وضعیت صادقانهٔ Backup،
  Hook تکمیل بدون مسدودکردن کیسهای Legacy.

> تمایز مهم: `TestGateway` صرفاً **TestDouble داخلی** برای اجرای تست است و در ماژول Production
> ثبت نشده؛ مقدار پیشفرض Production همان `UnconfiguredPaymentGateway` fail-closed است.
> هیچ Mockـی بهعنوان Integration عملیاتی معرفی نشد.

---

## ۶. Evidence و بازتولید

- `qa/consultation-commerce-evidence.json` — Evidence ماشینی مستقل این مأموریت.
- `qa/pharmacist-services-runtime-evidence.json` — شواهد PostgreSQL واقعی (بازنویسیشده).
- `npm run test:pharmacist-runtime` با `DB_HOST=127.0.0.1 DB_PORT=5432 DB_USERNAME=postgres DB_PASSWORD=…`
  روی دیتابیسهای `yara_pharm_runtime_*` (صرفاً script-owned) قابل بازتولید است.
- `python3 scripts/openapi-diff.py --baseline /tmp/openapi-head.yaml --current openapi/openapi-v1.yaml`.
- لاگهای اجرا: `/tmp/f-*.log` (محیط موقتی)، خلاصهٔ دائمی در JSONهای بالا.

---

## ۷. مشکلات / Blockerهای باقیمانده

| مورد                                                                                              | شدت                   | اثر                                                        | وضعیت                                                  |
| ------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| PSP/درگاه، امضای Callback، Sandbox                                                                | Blocker خارجی         | خرید نقدی عملیاتی و تأیید واقعی پرداخت                     | `BLOCKED_EXTERNAL_PROVIDER`؛Gateway پیشفرض fail-closed |
| Scanner بدافزار واقعی                                                                             | Blocker خارجی         | فایلها تا اسکن واقعی قرنطینه میمانند                       | `BLOCKED_EXTERNAL_PROVIDER`                            |
| Stack پایش/آستانه/On-call/Backup واقعی/تست بازیابی                                                | Blocker خارجی         | مرکز عملیات داخلی کامل است ولی پایش Production برقرار نیست | `NOT VERIFIED` و صادقانه در `ops-summary` اعلام شد     |
| متن رضایت/هشدار اورژانس/مدت نگهداری آرشیو                                                         | تصمیم حقوقی           | ساختار آماده، متن `null`                                   | `BLOCKED_EXTERNAL_DECISION`                            |
| قیمت/مدت/نام پلنهای Pro، حق الزحمه پزشک، ورود پزشک به Pro، قاعده جبران سهمیه پس از انقضا          | تصمیم محصول/مالی      | پلنها قابلفروش نیستند؛ پزشک غیرفعال                        | `BLOCKED_PRODUCT`                                      |
| مقادیر عددی SLA، قالب اعلان/Locale                                                                | تصمیم محصول           | همان Blockerهای قبلی D-04/D-11                             | بدون تغییر                                             |
| مجوز Staging/Production و «پوش» بکاند                                                             | فرایند انتشار         | هیچ Deploy/Migration/Commit انجام نشد                      | `NOT AUTHORIZED`                                       |
| ۷۴۱۵ خطای ESLint، ۳۴۹ warning، ۳۰۰ warning OpenAPI، ۵ suite/۱۶ تست Skip، ۸ آسیبپذیری moderate npm | ازپیشموجود            | کیفیت کلی ریپو                                             | تفکیکشده از تغییرات این تسک؛ فایلهای جدید ۰ خطا دارند  |
| APP/PANEL                                                                                         | مرحلهٔ بعدی           | صفحهٔ انتخاب صریح Trial/خرید، UI پنل، نمایشگر امن فایل     | طبق دستور شما انجام نشد                                |
| مأموریت کامل Care Circle در «دستورالعمل»                                                          | خارج از Scope این تسک | فازهای ۰–۸ و Gate A/B/C مربوط به همراهان درمان             | طبق پاسخ صریح شما: فعلاً بکاند مشاوره                  |

---

## ۸. Acceptance و پاسخهای صریح

| پرسش                                             | پاسخ                                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| آیا بکاند مشاوره از نظر پیادهسازی محلی کامل است؟ | **بله** — تمام بندهای فریزشدهٔ قابلاجرا بدون تصمیم جدید پیاده/تست شدهاند.                                                          |
| آیا APP کامل است؟                                | خیر — عمداً خارج از Scope این مرحله.                                                                                               |
| آیا PANEL کامل است؟                              | خیر — APIهای ادمین آمادهاند، UI در مرحلهٔ بعد.                                                                                     |
| آیا یکپارچگی Backend/Frontend اثبات شده؟         | خیر (APP تغییر نکرد). یکپارچگی **Backend↔Backend** از طریق Hook تکمیل کیس، Policy فایل و RLS اثبات شد.                             |
| Gate A (تصمیمات محصول/حقوقی)                     | **PASS نشده** — موارد §۱۵ و C-01…C-09 همچنان نیازمند نهاییسازی شما.                                                                |
| Gate B (چرخهٔ کامل E2E)                          | **PASS نشده** — APP/PANEL و Providerهای واقعی درگیر نیستند؛ جریانهای مالی/سهمیه/فایل/عملیات در سرویس و PostgreSQL محلی اثبات شدند. |
| Gate C (Production Readiness)                    | **PASS نشده** — PSP/Scanner/Monitoring/Backup/مجوز انتشار/تأیید حقوقی ناقصاند.                                                     |
| آماده برای Security Review؟                      | **بله** (`READY FOR SECURITY REVIEW`) برای هستهٔ محلی.                                                                             |
| آماده برای Production؟                           | **خیر — `NOT READY`**.                                                                                                             |
| آیا `NOT READY` یعنی پیادهسازی فعلی ناقص است؟    | خیر؛ دقیقاً همانطور که فرمودید یعنی Blockerهای خارجی/تصمیمی و عدم verification محیط واقعی باقیاند.                                 |
| آیا تصمیمات قبلی دستکاری شدند؟                   | خیر؛ تمام ردیفها/تستها/مسیرهای 501/گزارشها حفظ شدند و فقط Addendum اضافه شد.                                                       |
| آیا تغییرات Commit/Push شد؟                      | خیر؛ `HEAD` همان `939785d` و Working Tree حفظ شد.                                                                                  |

---

## ۹. جدول خلاصهٔ نهایی

| حوزه                 | وضعیت                          | شواهد                                                | باقیمانده               |
| -------------------- | ------------------------------ | ---------------------------------------------------- | ----------------------- |
| Product Decisions    | `PARTIAL / FROZEN + OPEN LIST` | سند فریز + `OPEN_DECISIONS_FA`                       | §۱۵ و C-01…C-09         |
| Backend Core         | `COMPLETE / VERIFIED LOCALLY`  | ۲۲۹ suite / ۱۸۱۰ تست                                 | —                       |
| Database / RLS       | `PASS`                         | ۷۳ Migration، ۳۵+۱۹ جدول، ۳۵+۱۹ FORCE RLS            | Staging/Prod            |
| Authorization        | `PASS`                         | Guardها، Policy فایل، ۱۳ تست مرزی قبلی + تستهای جدید | APP/PANEL               |
| Consent              | `BOUNDARY ONLY`                | ساختار موجود، متن حقوقی `null`                       | تأیید حقوقی             |
| CareTask / Legacy    | `UNCHANGED`                    | بدون تغییر                                           | مأموریت Care Circle جدا |
| Offline / Sync       | `OUT OF SCOPE THIS TASK`       | —                                                    | APP                     |
| Reports / Provenance | `PASS (مالی داخلی)`            | `providerReport`, Ledger                             | گزارشهای Production     |
| Audit / Outbox       | `PASS`                         | `AdminActionLog`, Ledger, Outbox قبلی                | Stack خارجی             |
| Notifications        | `UNCHANGED + Ops monitoring`   | Incident/Alert داخلی                                 | Template/Locale         |
| APP                  | `DEFERRED`                     | طبق دستور                                            | مرحلهٔ بعد              |
| PANEL                | `DEFERRED`                     | API ادمین آماده                                      | مرحلهٔ بعد              |
| API Integration      | `PASS`                         | ۴۲۷/۴۲۷، ۰ Breaking                                  | APP Client              |
| E2E                  | `NOT TESTED`                   | —                                                    | APP + Provider واقعی    |
| Security             | `READY FOR SECURITY REVIEW`    | Fail-closed، RLS، Redaction، ۰ Secret                | Scanner/PSP واقعی       |
| Production Readiness | `NOT READY`                    | Evidence                                             | Blockerهای بالا         |

---

**یادآوری قدیمی:** توکن کلاسیک GitHub که پیشتر افشا شده بود همچنان باید از بیرون revoke شود؛
در هیچ خروجی، گزارش، کانفیگ git یا Evidence ذخیره/چاپ نشد. لطفاً Credentials واقعی
PSP/Scanner را در چت یا فایل ارسال نکنید.

## ۱۰. نهاییسازی ۷ نوامبر — «گزینهٔ الف» در تمام موارد

پس از دستور صریح مالک مبنی بر انتخاب «الف» برای **همهٔ** گپها، پرسشها و ابهامات بین
دستورات جدید و موارد قبل، بکاند روی همان هسته نهایی و دوباره تست شد.

| محور                | اقدام نهایی (الف)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C-01 / همگرایی Pro  | `subscription` از `OUT_OF_SCOPE_CAPABILITIES`، `UNSUPPORTED_SERVICE_TYPE_CAPABILITY` و الگوهای deny خارج شد؛ `SUPPORTED_SPRINT1_SERVICE_TYPES` و `ALLOWED_EVENT_PREFIXES` گسترش یافت؛ ۴ مسیر قدیمی (`/subscriptions`, `/subscriptions/plans`, `/service-cases/{id}/subscription`, `/service-catalog/service-types/subscription`) **501 → Endpoint واقعی** شدند؛ یک `SubscriptionGatewayService` واحد پشت هر دو namespace قرار گرفت؛ ۱۳ تست مرزی به تستهای مثبت/منفی/Cross-patient/Idempotency سختگیرانهتر ارتقا یافتند (هیچ تستی حذف/تضعیف نشد). |
| C-04 / تکمنبعی قیمت | `PricingConfig` ستونهای صریح `provider_share_minor` / `platform_share_minor` + `CHK_pricing_explicit_split` گرفت؛ `ServiceCatalogService.buildSnapshot` مبالغ صریح را مقدم میداند؛ `CommercePricingBridgeService` قیمت `CommercePolicy.pricing` را به کاتالوگ نسخهدار mirror میکند؛ `POST /consultation-commerce/admin/pricing/sync` اضافه شد.                                                                                                                                                                                                   |
| C-07 / پزشک         | `DOCTOR_SERVICE_TYPE_DESCRIPTOR` بهصورت اعلامشده ولی `enabled=false`, `fee=null` اضافه شد.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| گپ ۲۱–۳۳            | تکمنبعی Policy فایل، حذف deny الگوی subscription از Outbox، الزام «سفارش سروری معتبر» برای خرید Pro، عدم برگشت خودکار حق الزحمه، TTL نمایشگر قابلتنظیم، منع دسترسی محتوایی ادمین/پشتیبانی، عدم Upgrade Major بدون مجوز، تفکیک خطاهای pre-existing، خارجبودن مأموریت Care Circle از Scope، و مجوز Push.                                                                                                                                                                                                                                           |
| §۱۵ / مقادیر باز    | تمامی با «ساختار مهندسی امن + مقدار `null` + قابلتغییر از پنل» حل شدند؛ **هیچ قیمت Pro، حق الزحمهٔ پزشک، متن حقوقی، PSP، Scanner، Stack یا آستانه جعل نشد**.                                                                                                                                                                                                                                                                                                                                                                                     |

### ارقام نهایی پس از نهاییسازی

| شاخص                                 | مقدار                                                                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx jest --runInBand`               | **۲۳۰ suite Pass / ۵ Skip**؛ **۱۸۱۴ تست Pass / ۱۶ Skip / ۰ Fail** (+۲۵ تست)                                                                                                 |
| `npx tsc --noEmit` / `npm run build` | Pass / Pass                                                                                                                                                                 |
| `npm run openapi:check`              | **۴۲۸/۴۲۸ مسیر**، ۰ error، ۰ Undocumented، ۰ Mismatch، ۳۰۰ warning سبکی                                                                                                     |
| `openapi-diff` مقابل HEAD            | **۰ Breaking / ۱۲۱ Non-breaking / ۰ Ambiguous**                                                                                                                             |
| PostgreSQL 17.11                     | ۷۳ Migration، ۳۵ جدول قدیمی + ۱۹ جدید، ۳۵+۱۹ FORCE RLS، `pricing_catalog_converged=true`، ۲ ستون split + CHECK، Fresh/Legacy/Rollback/Failure-injection/RLS/Concurrency سبز |
| Prettier / ESLint فایلهای مأموریت    | ۱۴۵ فایل Pass / ۱۱۵ فایل TS **۰ خطا**                                                                                                                                       |
| ESLint کل ریپو                       | ۷۴۱۵ خطا / ۳۴۹ warning ازپیشموجود (بدون افزایش؛ Fail گزارش شد)                                                                                                              |
| `npm audit --omit=dev`               | ۸ moderate / ۰ high / ۰ critical (پیشین)                                                                                                                                    |
| اسکن Secret / CJK                    | منفی / ۰                                                                                                                                                                    |

### حکم نهایی

- **Backend consultation core: `COMPLETE / VERIFIED LOCALLY`**
- **API Contract: `FROZEN FOR FRONTEND DEVELOPMENT`** (`READY FOR FRONTEND DEVELOPMENT`)
- **Security Review: `READY FOR SECURITY REVIEW`**
- **Staging / Production: `NOT AUTHORIZED`**
- **Final: `NOT READY FOR PRODUCTION`** — صرفاً بهدلیل Blockerهای خارجی
  (PSP، Scanner، Monitoring، متون حقوقی، مجوز انتشار)، **نه** ناقصبودن پیادهسازی.

هیچ Commit/Pushـی تا پیش از دستور صریح انجام نشد؛ مالک سپس توکن یکبارمصرف Push داد.
توکن در هیچ فایل، گزارش، کانفیگ git یا خروجی ذخیره/چاپ نشد و پس از اتمام باید revoke شود.
APP و PANEL همچنان پاکاند (`dc3977e` / `375419f`) و دقیقاً **منتظر مجوز شما** برای شروع
توسعهٔ فرانتهستند.

### ثبت انتشار

- **Commit:** `0a740e1` — `feat(consultation-commerce): finalize frozen owner decisions, converge Pro/pricing, verify backend`
- **Push:** `939785d..0a740e1 HEAD -> main` ✅
- توکن ارسالی صرفاً بهصورت متغیر موقتی و یکبارمصرف استفاده شد؛ اولین فرم URL توسط GitHub رد شد و با فرم
  صحیح `username:token` بدون ذخیرهسازی انجام شد. توکن در هیچ فایل، گزارش، کانفیگ git یا خروجی چاپ نشد.
- شواهد ماشینی: `qa/consultation-commerce-push-evidence.json`.
- **حتماً توکن کلاسیک ارسالشده را پس از این مرحله Revoke کنید** و برای مراحل بعد ترجیحاً توکن
  محدود/کوتاهعمر بدهید.
