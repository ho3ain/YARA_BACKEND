# Care Circle — Consent Model

## ۱. مدل

| مفهوم | منبع | قاعده |
|---|---|---|
| Relationship | `public.connections` | تنها مرجع رابطه؛ `status='active'`, `revoked_at IS NULL`, `expires_at > now()` |
| Consent | `user_profiles.relationship_consents` | یک ردیف `granted` جاری per relationship (unique index) + revision |
| Subject | `patients.user_id` | فقط بیمار موضوع می‌تواند grant/withdraw کند |
| Actor | کاربر احرازشدهٔ caregiver | باید `connection.acceptor_account_id` باشد |
| Scope | `permission_snapshot text[]` + `policy_version` | snapshot در زمان grant؛ تغییر مجوز Connection مستلزم رضایت جدید است (`CONSENT_SCOPE_CHANGED`) |
| Policy | `CURRENT_POLICY_VERSION` (اکنون `v1.1`) | نسخهٔ قدیمی ⇒ `CONSENT_POLICY_CHANGED` |
| Withdrawal | `status='withdrawn'` + `revoked_at/revoked_by` (CHECK constraint) | رابطهٔ جدید رضایت قدیمی را احیا نمی‌کند |

بررسی دسترسی: **هم** مجوز جاری Connection **و هم** snapshot رضایت باید مجوز را داشته باشند؛ صلاحیت رابطه/رضایت در transaction و با lock بررسی می‌شود (مسیرهای آزموده).

## ۲. رفتار آزموده‌شده

- grant با نسخهٔ نادرست یا مجوز متفاوت از Connection ⇒ 409 (۲ تست).
- withdraw توسط غیربیمار ⇒ 403؛ پس از withdrawal همهٔ مسیرهای آزموده deny می‌دهند.
- دو caregiver با رضایت مستقل؛ withdrawal یکی روی دیگری اثر ندارد.
- ایجاد مجدد رابطه رضایت قبلی را زنده نمی‌کند (تست revoke→re-add).
- content audience با predicate مشترک (رابطهٔ فعال + consented) هم‌خوان است (`content parity`).
- RLS measurement از همان قاعدهٔ consent استفاده می‌کند (تست نقش غیرمالک).

## ۳. Guardian و بیمار بدون حساب (OPEN / BLOCKED_EXTERNAL_DECISION)

- هیچ سیاست حقوقی/محصولی مصوبی برای guardian یا بیمار فاقد حساب وجود ندارد.
- رفتار فعلی: **fail-closed**؛ migration برای روابط قدیمی consent جعل نمی‌کند.
- تفاوت نقش‌ها (Supporter / Care Assistant / Authorized Representative) در این repo مدل نشده و نباید با حدس ساخته شود → DR-01.

## ۴. Migration و سازگاری

`src/migrations/1799300000002-RelationshipConsentAndLegacyBridge.ts`:
- جدول consent + unique current + CHECK وضعیت.
- bridge محافظه‌کارانه از `patient_caregivers` فقط برای پروژه‌سازی رابطه، **بدون** تولید consent.
- rollback مخرب در صورت وجود consent جدید اجرا نمی‌شود (تست‌شده در `test/care-circle-legacy-migration.e2e-spec.ts` ۳/۳).
- duplicate/orphan رابطه: migration به‌جای merge خودکار rollback می‌کند تا داده از دست نرود.

## ۵. شکاف‌ها

| ID | شکاف | وضعیت |
|---|---|---|
| CONSENT-01 | guardian/representative و بیمار بدون حساب | BLOCKED_EXTERNAL_DECISION |
| CONSENT-02 | متن و مبنای حقوقی رضایت | BLOCKED_EXTERNAL_DECISION |
| CONSENT-03 | رفتار در تغییر permission پس از grant در همهٔ مسیرها | جزئی PASS؛ مسیرهای plan/refill OPEN |
| CONSENT-04 | سیاست حذف/نگهداری سوابق رضایت | OPEN |
