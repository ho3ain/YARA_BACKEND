# YARA Care Circle — گزارش تکمیل ماژول در بک‌اند

- **تاریخ:** ۲۰۲۶-۱۱-۰۴
- **مخزن:** `YARA_BACKEND` — branch `main`، HEAD مبنا `f3ded3974580593b9e82051ca16ad6860272a32d`
- **وضعیت تغییرات:** working tree، **بدون commit / push / deploy / migration روی داده واقعی**
- **دامنه:** احراز هویت و مجوزدهی مؤثر بر Care Circle، دارو/پلن/intake/موجودی/refill، اندازه‌گیری، فعالیت، خلق و علائم، گزارش‌ها و adherence، CareTask، Connection و لایهٔ سازگاری، Consent، Audit، اعلان/outbox، آفلاین/Replay، RLS، migration، OpenAPI، تست و مستندات بک‌اند.
- **مستندات تفصیلی:** `docs/security/` (۱۳ سند) و شواهد اجرایی در `docs/audit/evidence/master-security-2026-11-04/`.

---

## A. حکم اجرایی

**`NOT READY`**

سه یافتهٔ P0 با بازتولید واقعی پیدا و **اصلاح و با تست بازگشتی اثبات** شدند (IDOR در اتصال installation، اجبار نقش owner برای RLS در boot، ذخیرهٔ خام refresh token همراه با قطع توکن بلند). یک یافتهٔ Medium دیگر (چرخش refresh token بدون `jti`) نیز در همین مسیر کشف و بسته شد. با این حال:

- **RLS در لایهٔ HTTP با نقش غیرمالک اثبات نشده** و در وضعیت فعلی حتی خواندن مشروع را صفر می‌کند (`RLS-CTX-01`).
- **ایمنی کامل notification/outbox** (crash پس از پذیرش provider، timeout، reconciliation، dead-letter) بدون provider واقعی قابل اثبات نیست.
- **تصمیم‌های حقوقی/محصولی** (Guardian، متن رضایت، retention audit، معنای انتقال دارو، نقش‌های غیر caregiver) مصوب نشده‌اند.
- پوشش رفتاری **همهٔ ۳۰۶ operation دامنهٔ Care Circle** کامل نیست؛ ماتریس مسیرها این را صریح `OPEN` نگه می‌دارد.

هیچ‌کدام از موارد باز به‌عنوان «آماده» ارائه نشده‌اند.

---

## B. یافته‌های امنیتی

| ID | شدت | حوزه | آسیب‌پذیری | بازتولید | اصلاح | تست بازگشتی | وضعیت |
|---|---|---|---|---|---|---|---|
| CC-F-01 | Critical | account-data / install identity | `POST /auth/device/link` با `principal_id` و بدون اثبات secret؛ اتصال installation قربانی به حساب مهاجم و انتقال سابقه/سهمیهٔ صادرات | `device-link-before.log` (401 انتظار، 200 دریافت) | الزام secret (body یا هدر)، مقایسه timing-safe، 401 یکسان، 409 برای حساب دیگر، transaction + `FOR UPDATE` | `account-lifecycle` ۱۴/۱۴ (شامل claim هم‌زمان) | **CLOSED_VERIFIED** |
| CC-F-02 | High | security / RLS bootstrap | `ALTER TABLE … ENABLE RLS` در boot؛ crash با نقش غیرمالک و اجبار استفاده از owner/superuser (که RLS را bypass می‌کند) | `runtime-restricted-before.log` (`must be owner of table records`, exit 1) | سه‌حالتی: owner→apply+هشدار صریح، restricted→verify و fail-closed، absent→رد به migration؛ بدون DDL در request path | unit ۶/۶ + boot با نقش محدود exit 0 + RLS suite ۶/۶ | **CLOSED_VERIFIED** (اجراپذیری) — لایهٔ HTTP همچنان `RLS-CTX-01` |
| CC-F-03 | High | auth / session storage | refresh token به‌صورت bearer خام در DB و `varchar(255)` که توکن بلند را بی‌صدا قطع می‌کرد (refresh همیشه 401، revoke ناممکن) | تحلیل + تست توکن > ۲۵۵ نویسه | ستون `refresh_token_hash` (SHA-256) + migration/backfill/unique + حذف plaintext + lookup/rotation/logout بر پایهٔ hash | `auth-session-security` ۵/۵ | **CLOSED_VERIFIED** |
| CC-F-10 | Medium | auth / rotation | بدون `jti`، توکن چرخش‌یافته در همان ثانیه با توکن قبلی یکسان بود → ردیف قبلی حذف و همان رشته دوباره ثبت می‌شد (پنجرهٔ replay) | `auth-session-security-final.log` (توکن برابر) | افزودن `jti` یکتا به refresh token در login و rotation | همان suite ۵/۵ | **CLOSED_VERIFIED** |
| CC-F-04 | Medium | OpenAPI / قرارداد | `openapi:generate` بدون `OPENAPI_OUTPUT` قرارداد دست‌نویس را بازنویسی می‌کرد | مشاهدهٔ مستقیم در همین مأموریت | guard در `scripts/build-openapi-spec.ts` + بازگردانی و تکمیل قرارداد | `openapi:check` (305/305، 0 mismatch) | **CLOSED_VERIFIED** |
| CC-F-07 | Medium | account-data / concurrency | رقابت دو حساب روی یک installation بدون lock | تست هم‌زمان | transaction + row lock + 409 | `account-lifecycle` ۱۴/۱۴ | **CLOSED_VERIFIED** |
| CC-F-05 | Medium | dependencies | ۲ Critical (`proxy-addr`, `handlebars`) و ۶ High در lockfile | `npm audit` | `npm audit fix` غیرشکننده؛ Critical=0، High=3 (نیازمند major) | build/typecheck/Jest پس از ارتقا سبز | **CLOSED_VERIFIED** برای Criticalها؛ بقیه **OPEN** |
| CC-F-09 | Medium | quality | بدهی lint در scope امنیتی/احراز هویت | `lint-scope-comparison.json` | Prettier + رفع assertion/typing در فایل‌های جدید | **۲۸۵ → ۱۰۵** خطا، فایل‌های جدید ۰ خطا | **OPEN** (باقی pre-existing) |
| CC-F-08 | Low | OpenAPI | مسیر مستند `/communication` بدون route واقعی | runtime registrations | حذف از قرارداد | `openapi:check` | **CLOSED_VERIFIED** |
| RLS-CTX-01 | High | database / RLS | `set_config(..., true)` در middleware و autocommit؛ context به transaction کوئری گره نمی‌خورد | `rls-runtime-role-final.log` → `own rows over HTTP = 0`، `pooled rows = 0` | نیازمند بازطراحی مورد تأیید (transaction-bound context) | — | **OPEN** |
| NOTIF-01 | High | notification/outbox | crash پس از پذیرش provider / timeout / reconciliation / dead-letter اثبات نشده؛ provider واقعی وجود ندارد | `notification-final.log` فقط provider پیکربندی‌نشده را اثبات می‌کند | طراحی state `UNKNOWN` + reconciliation | — | **BLOCKED_EXTERNAL_PROVIDER** |
| AUDIT-01 | Medium | audit | denial audit در لایهٔ احراز هویت/guard و retention نامشخص | بررسی مسیرها | نیازمند تصمیم + middleware ثبت denial | — | **OPEN** / **BLOCKED_EXTERNAL_DECISION** |

جزئیات کامل هر یافته: `docs/security/care-circle-threat-model.md`.

---

## C. پوشش مسیرها

| سنجه | مقدار |
|---|---|
| مسیرهای runtime | **۳۰۵ path** |
| operationهای runtime (Swagger) | **۳۷۴** |
| operationهای استخراج‌شده از AST کنترلرها | **۳۷۴** (منطبق) |
| ثبت‌های Express (شامل middleware) | **۷۵۹** |
| operationهای در دامنهٔ Care Circle (CSV) | **۳۰۶** |
| مسیرهای دارای تست HTTP/JWT/PostgreSQL در این مأموریت | ۵۹ operation (CareTask ۷، consent ۳، reports ۲، measurement، intake، activity، symptom، inventory event، device/refresh/logout و…) |
| مسیرهای با authorization اثبات‌شدهٔ رفتاری | همان ۵۹ (در suiteهای نام‌برده) |
| مسیرهای `OPEN` (بدون اثبات رفتاری کامل) | ۲۴۴ operation طبق ماتریس |
| مسیرهای legacy باقی‌مانده | فهرست در `docs/audit/CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md` و `CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md` |
| مسیرهای `NOT IMPLEMENTED` | ۳ operation عمدی 501 در `pharmacyMedication.controller.ts` |

**هشدار:** وجود guard/متادیتا اثبات امنیت نیست؛ ستون Status در ماتریس تنها بر پایهٔ تست اجرایی پر شده است.

---

## D. شواهد RLS

| مورد | نتیجه |
|---|---|
| Runtime role آزمون‌شده | `yara_runtime` — `rolsuper=false`، `rolbypassrls=false`، بدون مالکیت (`pg_has_role(...)=false`) |
| FORCE RLS | روی `measurement.records` و `record_components` فعال (`RLS forced=true` در لاگ initializer) |
| سیاست context | `set_config('app.user_id', $1, true)` فقط از JWT verified؛ نبود context ⇒ fail-closed |
| اتصال به transaction | **خیر** → `RLS-CTX-01` |
| تست ایزولاسیون DB (نقش غیرمالک) | ۶/۶ PASS: بیمار A/B، بدون context، caregiver با consent/revoke/withdrawal، رد نوشتن جعلی |
| تست HTTP | دسترسی cross-subject با 403/404 رد می‌شود؛ اما خواندن مشروع هم ۰ رکورد (`own rows over HTTP = 0`) |
| تست reuse pool | کوئری بدون context تازه: **۰ ردیف** (نشت مشاهده نشد) |
| Raw SQL | پالیسی‌ها در برابر انتخاب مستقیم با id بیمار دیگر همان نتیجهٔ صفر/خطا را می‌دهند |
| شکاف باقی‌مانده | `RLS-CTX-01` + پوشش RLS فقط برای measurement (`RLS-COV-01`) |

---

## E. شواهد تست

| اجرا | Command | Environment | DB | Passed/Failed/Skipped | Duration | Exit | Log |
|---|---|---|---|---|---|---|---|
| Jest کامل (final) | `npx jest --runInBand` | Node 20، DB/Redis محلی | `yara_care_test` | **1626 / 1→0 / 16** | ۸۱s | **0** | `jest-full-freeze.log` |
| Care Circle E2E | `jest --config test/jest-e2e.json --runInBand --runTestsByPath test/care-circle-revocation-sync.e2e-spec.ts` | JWT/HTTP/PostgreSQL/Redis | `yara_care_test` | **43 / 0 / 0** | ~۱۰s | 0 | `care-circle-e2e-final2.log` |
| account lifecycle | همان | HTTP/PostgreSQL | `yara_care_test_acct2` | **14 / 0 / 0** | ۴s | 0 | `account-lifecycle-final.log` |
| refresh/session | همان | HTTP/PostgreSQL | `yara_care_test_refresh` | **5 / 0 / 0** | ۳s | 0 | `auth-session-security-final2.log` |
| RLS نقش غیرمالک | همان + `RUN_RLS_RESTRICTED_E2E=1 DB_USERNAME=yara_runtime` | HTTP/PostgreSQL | `yara_care_test_restricted` | **6 / 0 / 0** | ۳s | 0 | `rls-runtime-role-final.log` |
| notification truth | همان | HTTP/PostgreSQL/Redis | `yara_care_test_notify` | **6 / 0 / 0** | ۳s | 0 | `notification-final.log` |
| legacy migration | همان + `RUN_CARE_CIRCLE_MIGRATION_TEST=1` | PostgreSQL (chain reverted past RLS) | `yara_care_test_legacy` | **3 / 0 / 0** | ۴s | 0 | `legacy-final4.log` |
| RLS initializer unit | jest runTestsByPath | — | — | **6 / 0 / 0** | ۴s | 0 | `rls-initializer-unit.log` |
| OpenAPI contract spec | jest runTestsByPath | — | — | **3 / 0 / 0** | ۱s | 0 | `openapi-contract-foundation.log` |
| OpenAPI check | `npm run openapi:check` | — | — | 305/305 documented | ۳s | 0 | `openapi-check-final.log` |
| migration تازه | `npm run migration:run` | PostgreSQL | `yara_care_test_final` | ۶۴ migration | ۱۳s | 0 | `migration-final.log` |
| build | `npm run build` | — | — | — | ۱۸s | 0 | `build-final2.log` |
| typecheck | `npx tsc --noEmit` | — | — | ۰ خطا | ۱۷s | 0 | `typecheck-final2.log` |
| clean install | `npm ci --no-audit --no-fund` | — | — | 848 package | ۱۵s | 0 | `npm-ci-final.log` |

تست اجرانشده به‌عنوان pass گزارش نشده است. ۱۶ تست skip همان تست‌های baseline (نیازمند DB/env اختصاصی) هستند؛ زیرمجموعهٔ مرتبط در همین جدول با env اجرا شده است. لازم به ذکر است legacy suite فقط با زنجیرهٔ migration برگشت‌داده‌شده به قبل از RLS اجرا می‌شود (MIG-01).

---

## F. کارهای باقی‌مانده

| اولویت | مورد | دلیل باز بودن | مالک پیشنهادی |
|---|---|---|---|
| P0 | `RLS-CTX-01`: اتصال context به transaction/connection همان کوئری | نیازمند بازطراحی interceptor/QueryRunner (پیشنهاد: AsyncLocalStorage + transaction per sensitive request) | Backend |
| P0 | ایمنی کامل outbox/notification | نیازمند provider sandbox یا تصمیم رسمی at-least-once + reconciliation | Backend + زیرساخت |
| P0 | Guardian/بیمار بدون حساب، متن و مبنای حقوقی رضایت | تصمیم حقوقی (DR-01/02) | حقوقی |
| P1 | پوشش رفتاری باقی mutationهای plan/inventory/refill/legacy | وقت اجرایی؛ تست‌های مربوطه وجود ندارد | Backend |
| P1 | Follow-up execution path | مجوز بدون مسیر اجرایی | محصول + Backend |
| P1 | Provenance `system`/device/imported و receive-time | نیازمند مدل و تصمیم | محصول |
| P1 | Retention/rotation کلید idempotency و snapshot | DR-03 | حقوقی/امنیت |
| P1 | Denial audit در entrypoint و retention audit | نیازمند طراحی مستقل | Backend + امنیت |
| P2 | ۳ آسیب‌پذیری High وابستگی (از جمله `nodemailer` major) | ارتقای major بدون تأیید انجام نشد | Backend |
| P2 | ۱۰۵ خطای lint pre-existing در scope امنیتی + بدهی سراسری | خارج از سطح تغییر این مأموریت | Backend |
| P1 | انتقال دارو با تمام سوابق | عمداً غیرفعال؛ DR-06 | محصول + حقوقی |

---

## G. تصمیم‌های خارجی

| ID | موضوع | نوع | وضعیت |
|---|---|---|---|
| DR-01 | Guardian / نمایندهٔ قانونی / بیمار بدون حساب | حقوقی-محصولی | BLOCKED_EXTERNAL_DECISION |
| DR-02 | متن و نسخهٔ رضایت | حقوقی | BLOCKED_EXTERNAL_DECISION |
| DR-03 | Retention/حذف audit و snapshot | حقوقی-امنیت | BLOCKED_EXTERNAL_DECISION |
| DR-04 | Reconciliation روابط تکراری/یتیم | داده | OPEN |
| DR-05 | نقش‌های غیر caregiver در CareTask | محصول | BLOCKED_EXTERNAL_DECISION |
| DR-06 | معنای انتقال دارو با سوابق | محصول-حقوقی | BLOCKED_EXTERNAL_DECISION (قابلیت غیرفعال) |
| DR-07 | Provider اعلان و تضمین تحویل | زیرساخت | BLOCKED_EXTERNAL_PROVIDER |
| DR-08 | Export به شخص ثالث | حقوقی | OPEN |
| DR-09 | مسیر mood-only | محصول | OPEN |

جزئیات: `docs/security/care-circle-open-decisions.md`.

---

## H. فایل‌های تغییر‌یافته

| دسته | فایل‌ها | دلیل |
|---|---|---|
| امنیت نصب دستگاه | `src/modules/account-data/services/devicePrincipal.service.ts`, `controllers/deviceRegistration.controller.ts`, `dto/link-install.dto.ts` | بستن IDOR + منطق claim اتمیک |
| نشست/توکن | `src/modules/auth/auth.service.ts`, `src/modules/auth/interfaces/authenticated-user.interface.ts`, `src/entities/auth/user-session.entity.ts`, `src/migrations/1799500000000-HashRefreshTokens.ts` | ذخیرهٔ digest، rotation با `jti` |
| RLS | `src/modules/security/services/rls-initializer.service.ts` (+spec), `src/modules/security/services/verificationChallenge.service.ts`, `src/modules/account-data/guards/install-or-jwt.guard.ts` | حذف DDL از boot، verify/fail-closed، رفع lint |
| قرارداد API | `openapi/openapi-v1.yaml`, `scripts/build-openapi-spec.ts`, `src/openapi-contract.foundation.spec.ts` | بازگردانی/تکمیل قرارداد ۳۰۵ مسیر + guard |
| وابستگی‌ها | `package-lock.json` | `npm audit fix` غیرشکننده |
| تست‌ها | `test/account-lifecycle.e2e-spec.ts` (+۲ تست), `test/auth-session-security.e2e-spec.ts` (جدید), `test/rls-runtime-role.e2e-spec.ts` (جدید) | تست بازگشتی یافته‌ها |
| مستندات | `docs/security/*` (۱۳ فایل), `docs/audit/CARE-CIRCLE-BACKEND-MODULE-COMPLETION-REPORT-2026-11-04.md`, `docs/audit/evidence/master-security-2026-11-04/*` | شواهد و تصمیم‌ها |
| قالب‌بندی | فایل‌های `src/modules/{security,auth,account-data}/**/*.ts` | Prettier (بدون تغییر رفتار) |

`git diff --check` بدون خطا؛ manifest و sha256: `docs/audit/evidence/master-security-2026-11-04/freeze-manifest.txt`.

---

## I. Final Gate

| پرسش | پاسخ |
|---|---|
| آیا P0 امنیتی باز است؟ | **بله** — `RLS-CTX-01` (و ذخیرهٔ اثبات‌نشدهٔ outbox به‌عنوان `BLOCKED_EXTERNAL_PROVIDER`) |
| آیا P0 عملکردی باز است؟ | **بله** — پوشش کامل ۳۰۶ operation، follow-up، و بازطراحی context |
| آیا RLS اثبات شده است؟ | **در لایهٔ DB بله** (نقش غیرمالک، ۶/۶)؛ **در HTTP خیر** |
| آیا تمام مسیرهای درمانی پوشش داده شده‌اند؟ | **خیر** — ۵۹ operation اثبات رفتاری، باقی `OPEN` |
| آیا Offline Revocation اثبات شده است؟ | برای intake/measurement/activity/symptom/CareTask/plan create/inventory event **بله**؛ برای بقیه `OPEN` |
| آیا تمام گزارش‌ها امن هستند؟ | دو endpoint جدید `care-reports` **بله**؛ مسیرهای progress/legacy/adherence قدیمی `OPEN` |
| آیا Audit کافی است؟ | برای موفقیت در مسیرهای حساس **بله**؛ denial و retention `OPEN` |
| آیا تست نهایی پس از Freeze اجرا شده است؟ | **بله** — `jest-full-freeze.log` (200/200، 1626 pass، 16 skip، exit 0) |

**حکم نهایی: `NOT READY`** — با پیشرفت اثبات‌شده در چهار یافتهٔ امنیتی و شواهد اجرایی کامل برای چهار مسیر P0؛ اما موارد باز بالا اجازهٔ ادعای آمادگی انتشار نمی‌دهند.
