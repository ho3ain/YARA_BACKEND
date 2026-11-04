# گزارش، adherence و provenance

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`**

## آنچه واقعاً پیاده و بخشی اثبات شده است

| مسیر | مجوز caregiver | مرز داده و شواهد |
|---|---|---|
| `GET /care-reports/{patientId}/intakes` | `view_reports` | SQL از patient medication به intake join می‌کند و `patient_id` را محدود می‌سازد؛ قفل Connection و consent تا پایان read و audit نگه داشته می‌شود. تست JWT/HTTP/DB مجوز مستقل، subject و race revoke دارد. |
| `GET /care-reports/{patientId}/adherence` | `view_adherence` | SQL projection را با patient medication همان subject join می‌کند. `view_reports` به‌تنهایی آن را اعطا نمی‌کند. تست مستقل و race برای دو گزارش جدید موجود است. |
| پاسخ intake | ثبت با `log_medications`؛ نمایش adherence جداگانه | در نبود `view_adherence` مقدار adherence در پاسخ به caregiver پنهان می‌شود؛ audit و projection intake در transaction مشترک بررسی شده‌اند. |

این دو endpoint جایگزین اثبات امنیت report/adherence/progress/export/device/import و analyticsهای legacy نیستند. تمامی آنها در [ماتریس](CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md) ثبت ولی اغلب `NOT VERIFIED` هستند. برای همهٔ routeها استقلال مجوز، authorization هنگام خواندن، audit denial، pagination و race باز است.

## منشأ و زمان در intake

| فیلد | معنی واقعی | محدودیت |
|---|---|---|
| `recorded_by_user_id` | actor احراز‌شده در write جدید | در ردیف legacy ممکن است null باشد. |
| `source_type` | `patient` یا `caregiver` در مسیر دستی جاری؛ schema `device`/`imported` را هم می‌پذیرد | device/import ingestion قابل اعتماد هنوز اثبات نشده؛ `system` در enum/schema پیاده نشده است. |
| `attribution.source` در گزارش | source ثبت‌شده یا `unknown` وقتی null است | `unknown` حدس زده نمی‌شود. |
| `taken_at` / `attribution.eventTime` | زمان وقوع گزارش‌شده؛ برای missed/skipped می‌تواند null باشد | به معنای زمان دریافت سرور نیست. |
| `created_at` / `attribution.recordedAt` | زمان ایجاد ردیف در سرور | در این قرارداد به‌عنوان recordedAt نمایش می‌یابد؛ از آن زمان وقوع فیزیکی نتیجه نگیرید. |
| `synced_at` / `attribution.syncedAt` | زمان sync فقط اگر مسیر معتبر آن را ثبت کند | در ورودی دستی موجود اغلب null؛ null را با created_at پر نکنید. |
| `expected_at` | زمان مورد انتظار/کلید occurrence؛ محدودهٔ گزارش بر اساس آن است | زمان واقعی مصرف نیست. |

نام‌های camelCase در attribution قرارداد پاسخ فعلی‌اند. timezone در بسیاری محاسبات بیمار `Asia/Tehran` پیش‌فرض دارد، ولی این endpoint timezone و تفکیک کامل event/record/receive/sync را برای همه domainها عرضه نمی‌کند؛ اطلاعاتی که نیست باید unknown بماند. هیچ UI یا سؤال timezone در این مأموریت تغییر نکرده است.

## معیار باقی‌مانده

Inventory و تست HTTP برای تمامی مسیرهای گزارش، adherence، progress، analytics، import/export و دستگاه؛ provenance system/device/import با روش قابل اعتماد؛ تفکیک زمان‌ها و timezone؛ race revoke و audit موفق/denial و جلوگیری از PHI در log. بدون اینها بسته‌شدن کل این gap ادعا نمی‌شود.
