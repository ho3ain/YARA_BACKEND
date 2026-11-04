# Care Circle — Data Provenance

## ۱. مدل فعلی intake

| فیلد | منبع | وضعیت |
|---|---|---|
| `source_type` | enum: `patient`, `caregiver`, `device`, `imported` (یا NULL برای دادهٔ قدیمی) | ✅ ثبت‌شده |
| `recorded_by_user_id` | actor سروری (هیچ‌گاه از body) | ✅ |
| `recorded_at` | زمان ثبت رکورد (server clock) | ✅ |
| `event_time` (زمان واقعی مصرف) | از ورودی با اعتبارسنجی بازه | ✅ |
| `synced_at` | زمان رسیدن به سرور در sync | ✅ |
| `source_type = system` | تولید سیستمی | ❌ پیاده نشده |
| `received_at` / timezone محلی رویداد | — | ❌ در مدل نیست |

گزارش `care-reports/{patientId}/intakes` این فیلدها را برمی‌گرداند و منبع نامعلوم تاریخی را **`unknown`** گزارش می‌کند (حدس زده نمی‌شود).

## ۲. قاعده‌ها

1. Actor هرگز از body خوانده نمی‌شود؛ `recorded_by_user_id` از هویت سرور.
2. دادهٔ قدیمی بدون منبع، `unknown` می‌ماند؛ backfill حدسی ممنوع.
3. `system` فقط برای داده‌ای که واقعاً سیستم تولید می‌کند (فعلاً وجود ندارد) رزرو شده.
4. ingest از device/imported: در کد مسیر معتبری که این منابع را با اثبات منبع ثبت کند وجود ندارد؛ مقدار enum کافی نیست → **OPEN**.
5. Export/report باید همان provenance را حفظ کند؛ گزارش جدید این کار را می‌کند، مسیرهای legacy بررسی نشده‌اند.

## ۳. شکاف‌ها

| ID | شکاف | اثر |
|---|---|---|
| PROV-01 | `system` پیاده/مدل نشده | گزارش‌های تولیدشده باید صریحاً unknown بمانند |
| PROV-02 | device/imported از مسیر معتبر ثبت نمی‌شوند | نمی‌توان ادعا کرد دادهٔ دستگاه قابل ردیابی است |
| PROV-03 | receive time و timezone رویداد | گزارش «چه زمانی رسید» و «در چه منطقه‌ای ثبت شد» کامل نیست |
| PROV-04 | مسیرهای legacy گزارش/export | ممکن است فیلد منبع را حذف یا بازنویسی کنند |
| PROV-05 | audit-provenance پیوند کامل | revision/consent در audit همهٔ مسیرها نیست |
