# راستی‌آزمایی CareTask

**تاریخ:** ۲۰۲۶-۱۱-۰۳ · **وضعیت کلی: `OPEN`**

CareTask مستقل از reminder occurrence است؛ linkage اختیاری باید متعلق به همان subject باشد. وضعیت‌ها `pending`, `accepted`, `in_progress`, `completed`, `cancelled`, `expired` و confirmationهای `none`, `requested`, `confirmed`, `rejected` هستند. actor از JWT و patient از سرور/رابطه تعیین می‌شوند؛ caregiver به `manage_care_tasks`، Connection فعال و consent معتبر نیاز دارد. تأیید/رد بیمار فقط توسط حساب واقعی patient انجام می‌شود؛ برای سایر نقش‌ها سیاست مستقل تأییدشده وجود ندارد و نباید با نقش caregiver جعل شود.

| قابلیت | آنچه بررسی شد | آنچه هنوز باز است |
|---|---|---|
| create/list/get | subject، scope، بازبینی مجوز در transaction و race خواندن با revoke؛ audit موفق | آزمون کامل همه nested ownership و denial audit. |
| update/assign/complete/cancel/confirm | کلید اختیاری per actor+operation، fingerprint، conflict تغییر payload، revalidation، snapshot رمزگذاری‌شده برای کلیدهای جدید | replay بدون کلید دقیقاً یک‌بار نیست؛ تمام نقش‌ها، تمام ownershipها و همه حالت‌های lifecycle آزموده نشده‌اند. |
| concurrency | assignment متقابل، complete در برابر cancel، deadlock واقعی PostgreSQL و bounded retry یک سناریو؛ بدون duplication audit در همان آزمون | proof فراگیر lock-order و همه سناریوهای deadlock/timeout. |
| audit/rollback | ثبت success در همان transaction؛ fault injection برای rollback mutation و key | ثبت همه denialها، correlation، retention و access control اثبات نشده است. |
| snapshot | AES-GCM با `MEDICAL_DATA_KEY`؛ ردیف‌های جدید snapshot رمزگذاری‌شده دارند | retention، key rotation/recovery، از دست رفتن کلید و decrypt پس از rotation تصمیم و تست ندارند. ردیف create تاریخیِ بدون ciphertext پاسخ جاری دارد نه snapshot تاریخی دقیق. |

تست‌های race و rollback از HTTP/JWT و PostgreSQL واقعی استفاده می‌کنند؛ unit mockها جایگزین آنها نیستند. برای نتایج پس از freeze [گزارش تست](CARE-CIRCLE-TEST-EXECUTION-REPORT.md) و برای تک‌تک operationها [ماتریس route](CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md) را ببینید.
