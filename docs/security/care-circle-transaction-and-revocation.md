# Care Circle — Transaction، Lock و Revocation

## ۱. مدل اتمیک مورد انتظار (و اعمال‌شده در مسیرهای آزموده)

`Actor (JWT) → Subject (PatientAccess) → Connection (lock) → Consent (lock) → Permission (جاری) → Ownership/Parent → RLS context → Mutation → Audit → Outbox → Commit`

ترتیب قفل ثابت در مسیرهای پیاده‌شده: ابتدا رکورد رابطه/رضایت (`connections` سپس `relationship_consents`)، سپس رکورد هدف (`care_tasks`, `medication_intake_logs`, `measurement.records`, `activity.*`, `symptom.*`, `medication.inventory*`) و در انتها idempotency/audit. ترتیب یکسان در همهٔ سرویس‌های دامنه **مستند** شده اما اثبات سراسری (که همهٔ نویسنده‌ها همین ترتیب را دارند) انجام نشده است.

## ۲. سناریوهای race که با PostgreSQL واقعی اجرا شده‌اند

| سناریو | تست | نتیجه |
|---|---|---|
| intake هم‌زمان با revoke که اول commit می‌شود | `care-circle-revocation-sync` | 403، بدون رکورد intake/audit |
| measurement sync هم‌زمان با revoke | همان | 403 |
| measurement plan + reminder هم‌زمان با revoke | همان | denial، بدون side effect |
| inventory event هم‌زمان با revoke | همان + `medicationInventory.service.spec.ts` | 403، موجودی/ledger بدون تغییر |
| CareTask list/detail در برابر revoke | همان | 403 |
| انتساب متقابل دو caregiver | همان | یکی موفق، دیگری 403/409 بدون خرابی |
| deadlock واقعی PostgreSQL در به‌روزرسانی دو task | همان | retry محدود، بدون duplicate؛ audit یک‌بار |
| complete/cancel هم‌زمان CareTask | همان | یک برنده، دیگری 409 |
| report read هم‌زمان با revoke | همان | 403 (lock روی رابطه) |
| notification dispatch پس از revoke | همان + `notification-delivery-truth` | rejection ثبت‌شده، بدون ارسال |
| تأیید بیمار هم‌زمان با تغییر task | همان | confirmation باطل و نیازمند تأیید مجدد |

همهٔ این‌ها در `docs/audit/evidence/master-security-2026-11-04/care-circle-e2e-after.log` (۴۳/۴۳) و فایل‌های suiteهای مربوط ثبت شده‌اند.

## ۳. الگوهای TOCTOU باقی‌مانده

| مورد | وضعیت | ریسک |
|---|---|---|
| سایر mutationهای plan (update/delete/activate) | pre-check بدون lock تراکنشی | write در حین revoke می‌تواند پس از لغو اعمال شود (فاصلهٔ check→write) |
| upsert/settings موجودی | بدون event اتمیک | تغییر موجودی بدون ledger/idempotency |
| refill transitions (بیمار/لغو) | بخشی آزموده | ناهمگامی lock |
| export/report legacy | برخی بدون lock رابطه | read پس از revoke |
| background jobs (adherence/reminder) | بدون revalidate در همهٔ مسیرها | نوشتن با رابطهٔ قدیمی |

## ۴. سیاست retry

- Deadlock/Serialization: retry محدود (۳ تلاش) با تشخیص کد `40P01/40001`، تنها در سرویس‌هایی که پیاده شده (CareTask، inventory event).
- خطاهای Authorization هرگز retry نمی‌شوند (`retryable: false` در پاسخ replay).

## ۵. توصیه

1. یک helper مشترک `withSubjectAuthorization(actor, subjectId, permission, work)` برای lock+revalidate+audit تا همهٔ نویسنده‌ها ترتیب یکسان داشته باشند.
2. انتقال idempotency به لایهٔ transaction (ثبت نتیجه پیش از commit، همان QueryRunner).
3. تست race برای هر فعل `PATCH/DELETE` مسیرهای درمان، نه فقط create/event.
