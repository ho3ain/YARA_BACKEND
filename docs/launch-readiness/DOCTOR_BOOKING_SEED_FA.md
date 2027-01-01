# سید دیتابیس نوبت‌دهی پزشک (تست دستی رزرو)

این سید فقط برای محیط **محلی / تست دستی** ساخته شده و نباید روی prod اجرا شود.
مایگریشن `1799900002051` عمداً ردیف‌های کاتالوگ و ظرفیت را در حالت `awaiting_product_approval`
نگه داشته است؛ این سید به‌صورت صریح تنها ردیف‌های مربوط به سناریوی تست دستی را
`product_approved` و `AVAILABLE` می‌کند.

## پیش‌نیازها
- PostgreSQL 17 با **تمام مایگریشن‌ها اجراشده** (`npm run migration:run`).
- اتصال با نقش دیتابیس دارای `BYPASSRLS` (مثلاً `postgres`) یا نقشی با مجوزهای لازم؛
  سید درون تراکنش `app.user_id` را روی ادمین `super_admin` تنظیم می‌کند تا تریگرهای
  اعتماد ارائه‌دهنده (`provider_claim_boundary`، `provider_authorization_boundary` و …) راضی شوند.
- مقداردهی `DB_PASSWORD` در `YARA_BACKEND/.env` (یا محیط شل)؛ رمزی در کد سید ذخیره نشده است.

## اجرا

پس از اجرای کامل مایگریشن‌ها و بالا آمدن PostgreSQL:

```bash
cd YARA_BACKEND
npm run seed:doctor-booking-slots
```

برای پاک‌کردن ردیف‌های تستی:

```bash
node qa/seed-doctor-booking-slots.mjs --cleanup --yes
```

## حساب‌ها و شناسه‌های ثابت

| نقش | ایمیل | رمز عبور | UUID |
|---|---|---|---|
| پزشک | `dr.booking@yara.health` | `Password123!` | `70000000-0000-0000-0000-000000000701` |
| بیمار (برای رزرو) | `patient.booking@yara.health` | `Password123!` | `70000000-0000-0000-0000-000000000702` |
| ادمین تأییدکننده (`super_admin`) | `admin.booking@yara.health` | `Password123!` | `70000000-0000-0000-0000-000000000703` |

- سرویس: `in_person_visit` («ویزیت حضوری در مطب») به مبلغ `۳٬۵۰۰٬۰۰۰ ریال`، مدت ۳۰ دقیقه، نگه‌داری ۱۵ دقیقه.
- مطب: «مطب دکتر عمرانی»، تهران، خیابان ولیعصر، پلاک ۱۲۳۴.
- اسلات‌ها: ۴ نوبت در روز (۰۹:۰۰، ۱۰:۰۰، ۱۱:۰۰، ۱۲:۰۰ به وقت تهران) برای ۷ روز آینده،
  وضعیت `AVAILABLE`، ظرفیت `۱` و `service_type_key = in_person_visit`.

## شبیه‌سازی دستی رزرو

1. لاگین با حساب بیمار `patient.booking@yara.health` و دریافت توکن JWT.
2. دریافت خدمات پزشک:

```bash
GET /booking/providers/70000000-0000-0000-0000-000000000701/services
```

3. دریافت نوبت‌های آزاد:

```bash
GET /booking/providers/70000000-0000-0000-0000-000000000701/availability?service_type_key=in_person_visit
```

4. ایجاد نگه‌داری (`hold`) با `slot_id` یکی از نوبت‌های برگشتی و `Idempotency-Key` حداقل ۸ کاراکتر:

```bash
POST /booking/holds
{
  "patient_user_id": "70000000-0000-0000-0000-000000000702",
  "provider_user_id": "70000000-0000-0000-0000-000000000701",
  "slot_id": "<UUID از availability>",
  "service_type_key": "in_person_visit"
}
```

سید مراحل الزامی تریگرها را رعایت می‌کند: ثبت Claim به‌صورت `submitted/self_declared`
و سپس تأیید آن توسط `super_admin` با `document_ids` و `version + 1`، تنظیم
`app.user_id`، و به‌روزرسانی نسخهٔ مجوزها هنگام تکرار.

سید اجرا را دوباره می‌توان تکرار کرد (idempotent)؛ اسلات‌هایی که already `BOOKED`/`HELD` شده‌اند
توسط سید بازنویسی نمی‌شوند تا رزروهای تستی از بین نروند.

تمام درج‌ها به‌صورت `SELECT` THEN `INSERT`/`UPDATE` انجام می‌شوند و از هیچ بند
`ON CONFLICT` استفاده نمی‌شود؛ بنابراین در صورت نبودِ یک ایندکس یکتای جزئی یا قدیمی‌تر
بودن برخی مایگریشن‌ها، خطای `there is no unique or exclusion constraint matching the
ON CONFLICT specification` رخ نخواهد داد. در صورت بروز خطای دیگری، پیام شامل
مرحلهٔ دقیق (`[step]`) است تا مشخص شود کدام جدول نیاز به مایگریشن دارد.

## تست قراردادی بدون دیتابیس

```bash
node --test qa/seed-doctor-booking-slots.test.mjs
```
