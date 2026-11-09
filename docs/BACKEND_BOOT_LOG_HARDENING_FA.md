# رفع هشدارها و خطاهای لاگ بکاند (Boot Log Hardening)

مبنای کد: `YARA_BACKEND` پس از `MASTER EXECUTION MISSION`. زبان: فارسی.
هدف: حذف هشدارها/خطاهای مشاهدهشده هنگام `npm run start:dev` روی محیط لوکال،
**بدون** جعل هیچ تصمیم مالک/حقوقی/پزشکی/Provider و بدون تضعیف RLS، احراز هویت،
ممیزی یا تستها.

## ۱) نگاشت دقیق هر خط لاگ → ریشه → اصلاح

| خط لاگ شما | ریشه در کد | اصلاح | نتیجه |
|---|---|---|---|
| ۸× `WARN [LegacyRouteConverter] Unsupported route path: "/…/(.*)"` | `src/app.module.ts` ثبت `IdempotencyMiddleware` با wildcards قدیمی `(.*)`؛ NestJS 11 / `path-to-regexp` v8 دیگر نمیپذیرد و هربار auto-convert میکند | تبدیل ۸ مسیر به شکل نامدار `{*path}` (`prescriptions`, `pharmacy`, `symptoms`, `routines`, `notifications`, `medication`, `measurement`, `content`) | **۰ هشدار LegacyRouteConverter** هنگام بوت. مرزهای middleware تغییر نکردهاند؛ تست `app-module.routes.spec.ts` و تست ارتقایافته `content-platform.security.foundation.spec.ts` (سختگیرانهتر) این را قفل میکنند |
| `WARN [RlsInitializerService] … BYPASSES row-level security` | نقش دیتابیس محلی `postgres` مالک جدول/superuser است؛ RLS توسط خود پراسس bypass میشود | پیام به `RLS_ENFORCEMENT_UNPROVEN (environment, not a runtime error)` بازنویسی شد + دستور دقیق remediation (نقش `NOSUPERUSER NOBYPASSRLS` بدون مالکیت جدول). **هیچ** RLSـای غیرفعال نشد | همچنان یک WARN صادقانه و قابل اقدام؛ ادعای «ایزولیشن اثبات شد» نمیشود |
| `LOG … payment_gateway.startup … configured:false` | PSP هنوز تصمیم باز مالک است؛ بوت Fail-Closed و عمدی | به payload لاگ `expected_fail_closed:true` و `owner_decision_key:'psp_provider'` اضافه شد | INFO شفاف؛ هیچ درگاه/امضا/پرداخت شبیهسازیشده ساخته نشد |
| `WARN … outbox.template_missing / NOTIFICATION_TEMPLATE_NOT_APPROVED` (۲ بار در دقیقه) | قالب/زبان اعلان K24 باز است؛ رویداد Outbox عمداً `failed/retryable` میماند | throttle به **یک WARN در ۵ دقیقه** + `expected_fail_closed:true` + `owner_decision_key` | رویداد همچنان Fail-Closed و قابل retry؛ لاگ آرام شد |
| `ERROR [Scheduler] POLICY_NOT_EFFECTIVE: scanner …` | `AttachmentScanService.scanPending` ← `PolicyRegistryService.active('scanner')`؛ policy تأییدنشده و `@nestjs/schedule` استثنا را ERROR + stack لاگ میکرد | `runGuardedCron` + `SchedulerFailureReporter`: خطای سیاستکمبود ⇒ **یک WARN throttled** با «skipped; state left unchanged» و fallback `0` کار | بدون ERROR/Stack؛ هیچ فایل `clean` و هیچ اسکن جعلی |
| `ERROR [Scheduler] POLICY_NOT_EFFECTIVE: payment_reconciliation …` | `CasePaymentService.expirePayments` cron | همان الگو؛ `expirePaymentsCron` جدا شد تا قرارداد مستقیم/تست/ادمین دستنخورده بماند | بدون ERROR؛ هیچ پرداخت منقضیشده جعلی |
| ۷× `ERROR [Scheduler] Error: Connection terminated due to connection timeout` | ۹ worker با `EVERY_MINUTE`/`EVERY_5_MINUTES` در **همان ثانیه** تراکنش باز میکردند؛ `DB_POOL_ACQUIRE_MS=5000` برای لپتاپ/DB کوچک کم بود | ① زمانبندی پخششده با همان فرکانس (`src/common/scheduler/cron-schedules.ts`: ثانیههای ۵…۵۵) ② `connectionTimeoutMillis` پیشفرض ۵←**۱۵** ثانیه ③ `keepAlive:true` + `keepAliveInitialDelayMillis=10000` ④ پوشش `runGuardedCron` روی تمام ورودیهای `@Cron` | رقابت اتصال حذف شد؛ خطای گذرا ⇒ یک WARN throttled، نه ۷ ERROR |
| `ERROR [ConsultationLifecycleScheduler] consultation lifecycle sweep failed; state left unchanged` | نتیجهٔ همان قطعی اتصال + یک باگ واقعی FK | علاوه بر موارد بالا: `SYSTEM_ACTOR` مصنوعی در ستونهای FKدار `cancelled_by` و `workflow_transitions.actor_user_id` مینوشت ⇒ ۵۰۰ واقعی | migration `1799900002006-SystemActorAuditIntegrity` ستون `actor_user_id` را nullable کرد؛ سرویس برای `actorKind='system'` مقدار `NULL` مینویسد و `actor_kind='system'` همچنان مرجع attribution است. **۰ خطای ۵۰۰ در sweep** |
| `ERROR [Scheduler] …` (سایر workerها) | همان burst | تمام ورودیهای cron بکاند (assignment, outbox, attachment-scan, reminder, retry, DLQ, notification recovery, medication adherence, content publish/campaigns, lifecycle sweep) توسط `runGuardedCron` محافظت شدند | خطاهای پیشبینیشده/گذرا throttled WARN؛ خطاهای واقعی همچنان **ERROR + stack** باقی میمانند (چیزی پنهان نمیشود) |

## ۲) فایلهای جدید

| فایل | نقش |
|---|---|
| `src/common/scheduler/cron-schedules.ts` | زمانبندی پخششدهٔ تمام workerهای DB با همان فرکانس |
| `src/common/scheduler/scheduler-failure.ts` | دستهبندی خطا (`policy_not_effective` / `transient_database` / `unexpected`)، خلاصهسازی بدون PHI/توکن، گزارش throttled و `runGuardedCron` |
| `src/common/scheduler/scheduler-failure.spec.ts` | ۱۲ تست دستهبندی، قرمزشدهسازی، throttling و fallback |
| `src/common/scheduler/cron-schedules.spec.ts` | ۳ تست فرکانس/عدمهمپوشانی ثانیهها |
| `src/app-module.routes.spec.ts` | قفلکردن `{*path}` و نبود `(.*)` |
| `src/migrations/1799900002006-SystemActorAuditIntegrity.ts` | nullable شدن `workflow_transitions.actor_user_id` با `down()` کامل |

## ۳) شواهد اجرا (محیط لوکال PostgreSQL 17)

| Gate | نتیجه |
|---|---|
| `npx tsc --noEmit` | ۰ خطا |
| `npm run build` | ۰ خطا |
| `npx jest` | **۲۳۳ suite / ۱۸۳۵ test Pass**؛ ۵ suite / ۱۶ test Skip ازپیشموجود (Skip ≠ Pass، حذف/غیرفعال نشدند) |
| `npm run openapi:check` | ۰ error / ۵۹۷ warning غیربحرانی پیشین؛ ۴۶۸ مسیر، ۰ Undocumented |
| بوت روی DB تازه (بدون policy فنی QA): ۰ `LegacyRouteConverter`، ۰ `ERROR [Scheduler]`، ۰ `Connection terminated` | ✅ |
| `qa:consultation-db:api-smoke` | **۹۲ / ۹۲ / ۰ Limitation** |
| `qa:launch-e2e` | **۲۳ / ۲۳** |
| `qa:consultation-db:verify` | **۹۲ / ۹۲** (پس از `--bootstrap --reset`) |
| `sweep` روی پروندهٔ با پنجرهٔ پذیرش منقضیشده | **۲۰۱** و `cancelled_by IS NULL`، بدون FK violation |

## ۴) کارهایی که عمداً انجام **نشد**

- هیچ policy `scanner` / `payment_reconciliation` / `notifications` جعل نشد؛آنها تصمیمات باز مالک و همچنان Fail-Closedاند.
- هیچ PSP، امضای Callback، قالب اعلان، Push/SMS، مانیتورینگ یا On-call ساختگی ساخته نشد.
- RLS غیرفعال/تضعیف نشد؛ پیام superuser صرفاً شفافتر شد.
- هیچ تستی حذف، skip یا تضعیف نشد؛ تنها یک assertion منسوخ (`(.*)`) به assertion سختگیرانهتر ارتقا یافت.
- هیچ Migrationـای روی Staging/Production اجرا نشد. migration جدید فقط محلی است؛ برای اعمال روی محیط خودتان `npm run migration:run` بزنید.
- ادعای `Production Ready` / `fully secure` / «بدون باگ» نشد؛ حکم کلی همچنان `READY FOR STAGING VALIDATION`.

## ۵) متغیرهای محیطی جدید/تغییرکرده

```dotenv
DB_POOL_ACQUIRE_MS=15000          # قبلاً 5000
DB_POOL_KEEPALIVE=true            # جدید
DB_POOL_KEEPALIVE_IDLE_MS=10000   # جدید
```

مقادیر قدیمی `DB_POOL_MAX`, `DB_POOL_IDLE_MS`, `DB_STATEMENT_TIMEOUT_MS` بدون تغییر باقیاند.
