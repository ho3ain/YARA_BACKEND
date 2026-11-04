# راستی‌آزمایی offline، replay و لغو دسترسی

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`** · این سند فقط به backend و دادهٔ آزمایشی مربوط است.

## مرز امنیتی

هویت actor از JWT سرور است؛ `patient_id` یک درخواستِ subject است، نه اثبات مالکیت. برای caregiver، Connection فعال و منقضی‌نشده و consent همان رابطه و هم مجوز جاری و هم snapshot رضایت باید معتبر باشند. در writeهای فهرست‌شده، `PatientAccessService.lockCurrentCaregiverAccess` در transaction اتصال و سپس consent را با قفل خواندن بررسی می‌کند. حذف/لغو رقیب که زودتر قفل بگیرد، پیش از write باعث denial می‌شود. این یک نقطهٔ ترتیب برای همان مسیرهاست، نه اثبات همه مسیرهای سیستم.

| مسیر | شواهد HTTP/JWT/PostgreSQL | حد ادعا |
|---|---|---|
| intake دارو | replay با actor و fingerprint، denial پس از revoke؛ مالکیت plan؛ rollback audit و projection؛ سه retry | مسیرهای دیگر دارو و refill اثبات نشده‌اند. |
| measurement record | write و replay در برابر Connection/consent جاری؛ nested ownership و race revoke | اعتبار catalog/plan پیش از transaction بررسی می‌شود؛ همه تغییرات هم‌زمان catalog/plan و replay پس از آن اثبات نشده‌اند. |
| activity log | عدم پذیرش plan بیمار دیگر و رد replay بعد از withdrawal | aggregation بعد از commit و هنگام replay دوباره فراخوانی می‌شود؛ شکست و تکرار side effect باز است. |
| symptom/mood log | permission علائم مستقل از خلق؛ رد replay پس از برداشت مجوز خلق | بررسی active بودن plan پیش از transaction است؛ race تغییر plan و تمام side effectها اثبات نشده‌اند. |
| ایجاد measurement plan | race واقعی revoke، سه retry هم‌زمان با یک plan/reminder/occurrence/audit، conflict و rollback audit | سایر planها پوشش معادل ندارند؛ validation catalog قبل از replay می‌تواند replay قدیمی را رد کند. |
| inventory event | انتظار روی قفل و 403 پس از revoke؛ سه retry یک ledger/audit؛ conflict note/actor؛ rollback audit و reminder | upsert/settings و مسیرهای مجاور اثبات نشده‌اند؛ پاسخ replay رویداد اصلی به‌علاوه موجودی فعلی است. |
| CareTask | mutationهای keyed، removal/withdrawal/expiry و replay؛ read/revoke؛ رقابت complete/cancel، assignment متقابل و یک deadlock واقعی | تمام ترکیب‌های ownership، نقش و زمان‌بندی اثبات نشده‌اند؛ retention و rotation snapshot باز است. |

## سیاست کلید و پیامدها

- middleware عمومی idempotency تضمین سراسری نمی‌دهد. برای endpointهای دارای کلید اختصاصی، کلید الزامی نیست مگر قرارداد همان endpoint بگوید. بدون کلید، replay امن و یک‌باربودن تضمین نمی‌شود.
- شناسهٔ رویداد inventory لازم است و تکرار با actor یا payload متفاوت conflict می‌دهد؛ رویدادهای تاریخی با actor نامعلوم fail-closed هستند.
- authorization فعلی پیش از تحویل replay دوباره بررسی می‌شود؛ پاسخ ذخیره‌شده مجوز دائمی نیست. گزارش خطای 403 و `retryable: false` در مسیرهای مربوط صرفاً برای مواردی است که کد و تست مربوط ثابت می‌کنند، نه همهٔ خطاها.
- `ConnectionSyncValidationService` caller اجرایی شناسایی‌شده ندارد؛ وجود کلاس مدرک اجرای background/sync نیست. مسیر offline عمومی، partial replay، راه‌اندازی مجدد process و شکست شبکه با DB-state برای تمام domainها کامل نشده است.
- ترتیب Connection ← consent در helper مشترک و ترتیب قفل‌های دامنه باید برای همه callerها و queueها اثبات شود؛ bounded retry فعلی CareTask شامل همه تراکنش‌های محصول نیست.

## بازتولید و مدارک

`test/care-circle-revocation-sync.e2e-spec.ts` با AppModule، JWT، throttler فعال، PostgreSQL و Redis آزمایشی اجرا شده؛ خروجی خلاصهٔ پایدار در `evidence/` و دستور و نتایج در [گزارش آزمون](CARE-CIRCLE-TEST-EXECUTION-REPORT.md) ثبت می‌شود. یک mock واحد مدرک race یا rollback DB نیست. ماتریس routeها با موارد `NOT VERIFIED`: [CSV](CARE-CIRCLE-ROUTE-INVENTORY.csv).
