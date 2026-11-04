# Care Circle — Route Authorization Matrix

## منابع و تاریخ

| مصنوع | مسیر | تاریخ تولید | محتوا |
|---|---|---|---|
| Runtime OpenAPI | `docs/audit/evidence/master-security-2026-11-04/runtime-openapi.yaml` | ۲۰۲۶-۱۱-۰۴ | **۳۰۵ path / ۳۷۴ operation** از AppModule واقعی |
| Express registrations | `docs/audit/evidence/master-security-2026-11-04/runtime-registrations.json` | ۲۰۲۶-۱۱-۰۴ | ۷۵۹ ثبت route/middleware |
| Controller AST inventory | `docs/audit/CARE-CIRCLE-ROUTE-INVENTORY.csv` | ۲۰۲۶-۱۱-۰۲ (بدون تغییر معنایی از آن زمان) | ۳۷۴ operation، ۳۰۶ در دامنهٔ Care Circle |
| Authorization matrix | `docs/audit/CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md` | ۲۰۲۶-۱۱-۰۲ | ماتریس محافظه‌کارانه با `NOT VERIFIED` صریح |
| Contract spec (curated) | `openapi/openapi-v1.yaml` | ۲۰۲۶-۱۱-۰۴ بازسازی شد | ۳۰۵ path، `npm run openapi:check` سبز |

**هشدار روش‌شناسی:** ثبت شدن route در Express یا داشتن `@UseGuards` در metadata **اثبات authorization نیست**. تنها ردیف‌هایی در این سند «PASS» دارند که تست HTTP/JWT/DB واقعی متناظر در evidence موجود است.

## ستون‌های ماتریس

`Method, Route, Domain, Actor, Subject, Permission, Consent, Ownership, Transaction, Audit, Idempotency, Replay, Test, Status`

قواعد اعمال‌شده در ساخت ماتریس:
- Actor همیشه از `request.user` سروری؛ هیچ ردیفی با actor از body به‌عنوان PASS ثبت نشده است.
- Subject فقط از `PatientAccessService.resolvePatientForActor/resolvePatientIdForActor`.
- `NOT IMPLEMENTED` برای سه endpoint عمدی `501` در `pharmacyMedication.controller.ts` ثبت شده و به‌عنوان پوشش شمرده نمی‌شود.
- ردیف‌هایی که guard سطح controller دارند اما تست رفتاری ندارند: `OPEN` (نه PASS).
- `Consent` فقط برای مسیرهایی `VERIFIED` است که رابطه + رضایت جاری را بررسی می‌کنند (intake، measurement record، activity، symptom/mood، CareTask، measurement plan، inventory event، report/adherence).

## جمع‌بندی پوشش (بر پایهٔ شواهد اجرایی، نه metadata)

| گروه | operation | تست HTTP/DB اجراشده | وضعیت |
|---|---|---|---|
| CareTask (۷) | 7 | `test/care-circle-revocation-sync.e2e-spec.ts` (۸ تست اختصاصی) | **PASS** برای create/list/get/update/assign/complete/cancel/confirm, idempotency, race, deadlock, revoke |
| relationship-consents (۳) | 3 | همان فایل (۳ تست) | **PASS** |
| care-reports (۲) | 2 | همان فایل (۷ تست) | **PASS** برای این دو endpoint |
| measurement records (۳+sync) | 4 | همان فایل + `test/rls-runtime-role.e2e-spec.ts` | اپلیکیشن **PASS**؛ RLS-HTTP **OPEN** |
| measurement plans | 6 | `test/care-circle-revocation-sync.e2e-spec.ts` (plan/reminder atomicity + revoke) | **PASS** برای create؛ سایر افعال **OPEN** |
| intake (create/list) | 2 | همان فایل | **PASS** |
| activity logs/plans | 6 | همان فایل (cross-subject + replay) | **PASS** برای logها؛ plan mutationها **OPEN** |
| symptom/mood logs | 5 | همان فایل (mood grant withdrawal) | **PASS** برای logها؛ planها **OPEN** |
| medication inventory event | 1 | `test/care-circle-revocation-sync.e2e-spec.ts` + `medicationInventory.service.spec.ts` | **PASS** برای event؛ upsert/settings **OPEN** |
| refill | 4 | `test/pharmacist-refills.e2e-spec.ts` (۸/۸) | **PASS** برای مسیر آزمودهٔ pharmacist؛ بیمار/لغو **OPEN** |
| medication CRUD/plan | ~20 | پراکنده در unit/DB-gated | **OPEN** (پوشش رفتاری کامل وجود ندارد) |
| auth/device/link, refresh, logout | 4 | `account-lifecycle` و `auth-session-security` | **PASS** پس از اصلاح |
| سه stub داروخانه | 3 | — | `NOT IMPLEMENTED` |

## ردیف‌های حساسی که به‌صراحت OPEN هستند

1. `PATCH /medication/my/...` (ویرایش دارو/پلن) — فقط owner check در سرویس؛ مسیر کامل رابطه/رضایت/مجوز/audit با تست HTTP اثبات نشده.
2. `PUT/PATCH /medication/inventory/settings` و upsert موجودی — بدون رویداد ledger/idempotency دامنه‌ای.
3. `POST/DELETE /medication/*/plans/:id/...` باقی‌مانده — فقط بخش create آزموده شده.
4. `GET /progress/*` و `GET /medication-adherence/*`: محدودسازی subject و مجوزهای گزارش‌ها برای همهٔ افعال اثبات نشده؛ دو endpoint جدید `care-reports` مستقل و آزموده‌اند.
5. `notification/*` admin/dispatch — مجوز نقش بررسی شده، اما سناریوهای provider/outbox باز است.
6. `measurement/plans` read/update/delete — قرارداد transaction-alert فقط برای create تست شده است.
7. همهٔ مسیرهای `legacy` که به projection `patient_caregivers` تکیه می‌کنند باید در بازبینی بعدی به `Connection` منتقل شوند (فهرست در `docs/audit/CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md`).

## قواعد ثابت (نباید نقض شوند)

- presence of `GET` authorization ≠ `PATCH` security؛ هر فعل جداگانه بررسی می‌شود.
- `view_*` به معنی `log_*` نیست؛ `manage_medication_plan` به معنی دسترسی به بیمار دیگر نیست.
- گزارش/ adherence / alert / follow-up مستقل‌اند؛ mood/symptoms پیش‌فرض خاموش.
- هیچ ردیفی با «middleware سراسری دارد» یا «metadata دارد» PASS نمی‌شود.
