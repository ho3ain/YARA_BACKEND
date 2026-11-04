# YARA Care Circle — ارزیابی امنیتی بک‌اند

- **تاریخ:** ۲۰۲۶-۱۱-۰۴ (Asia/Tehran)
- **HEAD مبنا:** `f3ded39` روی `main`؛ تغییرات این مأموریت در working tree و **commit/push نشده‌اند**.
- **دامنه:** فقط `YARA_BACKEND` — احراز هویت، مجوزدهی، Care Circle، ارتباط، رضایت، گزارش، اعلان/outbox، آفلاین/Replay، RLS، migration، OpenAPI، تست‌ها.
- **خارج از دامنه:** APP/PANEL/WEBSITE، provider واقعی Push/SMS/SMTP، deploy و migration روی داده واقعی.
- **حکم:** `NOT READY` — با پیشرفت اثبات‌شده در چند مسیر P0 و باقی‌ماندن موارد باز که در بخش ۶ فهرست شده‌اند.

## ۱. روش

1. Inventory ماشینی: ۸۴ controller، ۱۰۷ entity، ۳۰ permission، ۳۰۵ path / ۳۷۴ operation در runtime (`docs/audit/evidence/master-security-2026-11-04/runtime-openapi.yaml` و `runtime-registrations.json`، ۷۵۹ ثبت مسیر Express).
2. اجرای واقعی: PostgreSQL 17 محلی (`:55439`) و Redis 8 (`:56379`)؛ DBهای `yara_care_test*` جداگانه برای هر suite. نقش اجرایی برنامه در سناریوی RLS: `yara_runtime` با `NOSUPERUSER NOBYPASSRLS` و بدون مالکیت جدول.
3. بازتولید قبل از اصلاح: هر یافتهٔ P0 با تست اجراشده که **قبل از fix شکست خورده** و پس از fix سبز شده است، یا با شواهد مستقیم DB بررسی شده.
4. ادعاهای «Secure/Fully Authorized/Zero Vulnerability» استفاده نشده‌اند؛ هر مسیر بدون تست اجرایی `OPEN` است.

## ۲. یافته‌های اصلی (خلاصه)

| ID | شدت | موضوع | وضعیت |
|---|---|---|---|
| CC-F-01 | Critical | `POST /auth/device/link` با گرفتن `principal_id` و بدون اثبات secret، installation متعلق به دستگاه دیگر را به حساب مهاجم متصل می‌کرد و سابقه/سهمیهٔ صادرات آن را منتقل می‌کرد (IDOR). | **اصلاح‌شده + تست بازگشتی** |
| CC-F-02 | High | `RlsInitializerService` هنگام boot همیشه `ALTER TABLE … ENABLE ROW LEVEL SECURITY` اجرا می‌کرد؛ با نقش غیرمالک، کل برنامه با `must be owner of table records` از کار می‌افتاد و عملاً نقش owner/superuser (که RLS را bypass می‌کند) را به تولید تحمیل می‌کرد. | **اصلاح‌شده + تست نقش محدود** |
| CC-F-03 | High | Refresh token به‌صورت متن در `auth.user_sessions.refresh_token` ذخیره می‌شد و ستون `varchar(255)` توکن بلندتر (با `jti`) را بی‌صدا قطع می‌کرد؛ نتیجه: refresh همیشه 401 و عدم امکان revoke. | **اصلاح‌شده + migration + تست** |
| CC-F-04 | Medium | `npm run openapi:generate` بدون `OPENAPI_OUTPUT` قرارداد دست‌نویس `openapi/openapi-v1.yaml` را بازنویسی می‌کرد (یک بار در همین مأموریت بازتولید شد و بازگردانده/تکمیل شد). | **اصلاح‌شده (guard) + سند ۳۰۵ مسیر** |
| CC-F-05 | Medium | وابستگی‌ها: ۲ Critical (`proxy-addr`, `handlebars`) و ۶ High. | **Criticalها رفع شد**؛ ۳ High باقی (نیازمند major) |
| CC-F-06 | High (باز) | RLS در HTTP: `set_config(..., true)` در middleware و در autocommit اجرا می‌شود و به transaction کوئری‌ها گره نمی‌خورد؛ با نقش runtime، خواندن مشروع صفر رکورد برمی‌گرداند (fail-closed) و اثبات ایزوله‌سازی HTTP وجود ندارد. | **OPEN — RLS-CTX-01** |
| CC-F-07 | Medium | رقابت دو حساب روی یک installation؛ هر دو می‌توانستند claim شوند. | **اصلاح‌شده (transaction + row lock + 409)** |
| CC-F-08 | Low | `/communication` در spec مستند بود ولی هیچ route در runtime نداشت. | **از قرارداد حذف شد** |
| CC-F-09 | Medium | بدهی lint در scope امنیتی/احراز هویت (۲۸۵ خطا) و در Care Circle. | **۲۸۵ → ۱۰۵ خطا**؛ باقی مستند |
| CC-F-10 | Medium | چرخش refresh token بدون `jti` می‌توانست در همان ثانیه همان توکن را دوباره صادر کند؛ ردیف قدیمی حذف و hash یکسان دوباره ثبت می‌شد → پنجرهٔ replay. | **اصلاح‌شده + تست** |

جدول کامل با سناریوی حمله، بازتولید، ریشه، اصلاح و تست بازگشتی: [care-circle-threat-model.md](care-circle-threat-model.md).

## ۳. آنچه اثبات شد (با تست اجرایی)

- JWT: بدون توکن/بدشکل/منقضی/issuer یا audience نامعتبر/الگوریتم اشتباه/حساب معلق/توکن کاربر دیگر در مسیرهای Care Circle رد می‌شوند؛ این موارد در `test/care-circle-revocation-sync.e2e-spec.ts` و suiteهای امنیتی موجود پوشش دارند.
- Actor از هویت سرور، Subject از `PatientAccessService` و Relationship/consent/permission جاری در write و replay دوباره بررسی می‌شوند (intake، measurement record، activity log، symptom/mood log، CareTask، measurement plan، inventory event).
- Revoke/expiry/withdrawal در قرائت و نوشتن روی مسیرهای آزموده اثر می‌گذارند و race تست‌شده‌شان deny می‌دهد.
- رضایت به رابطهٔ مشخص، نسخهٔ سیاست و snapshot مجوزها گره خورده است؛ رابطهٔ جدید رضایت قدیمی را احیا نمی‌کند.
- گزارش‌ها و adherence با مجوزهای مستقل و scope بیمار؛ دسترسی cross-subject و tampering رد می‌شود.
- پالیسی‌های RLS در لایهٔ DB با نقش غیرمالک درست عمل می‌کنند (نوشتن با جعل actor رد می‌شود، بدون context هیچ رکوردی دیده نمی‌شود).
- Refresh token فقط به‌صورت SHA-256 ذخیره می‌شود، روی refresh می‌چرخد، با logout باطل می‌شود و توکن بلندتر از ۲۵۵ نویسه پشتیبانی می‌شود.
- `POST /auth/device/link` بدون اثبات secret پاسخ ۴۰۱ می‌دهد؛ claim دومین حساب ۴۰۹ می‌گیرد؛ claim هم‌زمان فقط یک برنده دارد و سهمیهٔ صادرات به همان حساب منتقل می‌شود.

## ۴. آنچه اثبات نشد / باز است

1. **RLS در HTTP با نقش runtime** (RLS-CTX-01): تا وقتی context درون همان transaction/همان connection اجرا نشود، RLS «در دسترس اما غیرفعال برای پاسخ‌های HTTP» است. هیچ نشت cross-patient در تست مشاهده نشد (نتیجهٔ صفر رکورد)، اما این وضعیت هم اثبات امنیت کامل نیست و هم قابلیت را می‌شکند.
2. **تقارن کامل پوشش مسیرها**: ماتریس ۳۰۶ operation در دامنهٔ Care Circle دارد، ولی «وجود ردیف» با «اثبات رفتاری» یکی نیست؛ ستون Status در ماتریس فقط برای ردیف‌هایی PASS است که تست اجرایی دارند.
3. **Notification/outbox**: provider واقعی وجود ندارد؛ crash پس از پذیرش provider، timeout، reconciliation و exactly-once اثبات نشده‌اند (`PROVIDER_ACCEPTED ≠ DELIVERED`).
4. **Follow-up execution path**: مجوز `receive_followups` هست ولی مسیر اجرایی اعلان follow-up وجود ندارد.
5. **Provenance**: `source_type = system` پیاده نشده؛ device/imported معتبر از مسیر ingest اثبات نشده؛ زمان receive/timezone کامل نیست.
6. **Guardian/بدون حساب**: سیاست حقوقی ندارد → fail-closed و Decision Required.
7. **انتقال دارو با تمام سوابق**: عمداً غیرفعال؛ نیازمند تصمیم محصولی (DR-06).
8. **Audit denial و retention**: audit موفقیت در مسیرهای حساس اتمیک است، اما denial audit در entrypoint احراز هویت و سیاست نگهداری/دسترسی به audit مصوب نشده است.
9. **Globals**: lint سراسری و اجرای یکپارچهٔ کل E2Eها به‌دلیل محدودیت منابع تکمیل نشده؛ اعداد در [care-circle-final-verification.md](care-circle-final-verification.md) با exit code و skip گزارش شده‌اند.
10. **وابستگی‌ها**: ۳ High باقی‌مانده (از جمله `nodemailer` که نیاز به ارتقای major دارد) بدون تأیید ارتقا داده نشدند.

## ۵. تغییرات این مأموریت (کد)

| فایل | تغییر و دلیل |
|---|---|
| `src/modules/account-data/services/devicePrincipal.service.ts` | `linkToUser` اکنون secret را الزام می‌کند، با row lock و transaction، و `409 INSTALL_ALREADY_LINKED` برای حساب دیگر. |
| `src/modules/account-data/controllers/deviceRegistration.controller.ts` + `dto/link-install.dto.ts` | ورودی typed با اعتبارسنجی hex-64 و پذیرش secret از body یا `X-Install-Secret`. |
| `src/modules/security/services/rls-initializer.service.ts` | حالت‌های `owner` / `restricted` / `absent`؛ در نقش محدود فقط **verify** و در صورت نبود policy **fail-closed**؛ عدم اجرای DDL در request path. |
| `src/modules/auth/auth.service.ts`, `src/entities/auth/user-session.entity.ts` | ذخیرهٔ digest، lookup/rotation/logout بر پایه hash. |
| `src/migrations/1799500000000-HashRefreshTokens.ts` | افزودن ستون hash، backfill، NOT NULL، unique index، حذف ستون plaintext؛ `down` بدون بازگرداندن plaintext. |
| `scripts/build-openapi-spec.ts` | guard جلوگیری از بازنویسی قرارداد دست‌نویس بدون `OPENAPI_WRITE_TRACKED=1`. |
| `openapi/openapi-v1.yaml` | بازگردانی قرارداد curated + ۹ مسیر Care Circle + ۳ مسیر جامانده + حذف stub غیرقابل‌دسترس؛ ۳۰۵ path و `openapi:check` سبز. |
| `package-lock.json` | `npm audit fix` غیرشکننده؛ حذف ۲ Critical. |
| `test/account-lifecycle.e2e-spec.ts` | دو تست بازگشتی برای اثبات secret و رقابت claim. |
| `test/auth-session-security.e2e-spec.ts` | ۵ تست جدید ذخیره/چرخش/revoke طولانی/توکن جعلی. |
| `test/rls-runtime-role.e2e-spec.ts` | ۶ تست RLS با نقش غیرمالک و HTTP واقعی. |

## ۶. حکم

**`NOT READY`** — حتی با احتساب اصلاحات بالا، موارد باز P0 (RLS-CTX-01، ایمنی کامل outbox، تصمیم‌های حقوقی Guardian/رضایت، و نبود provider واقعی) اجازهٔ ادعای آمادگی تولید نمی‌دهند. جزئیات gate در [care-circle-final-verification.md](care-circle-final-verification.md).
