# Care Circle — Audit Policy

## ۱. آنچه امروز ثبت می‌شود (اثبات‌شده با DB)

| عملیات | محل ثبت | اتمیک با mutation |
|---|---|---|
| intake create (incl. replay) | `audit.medical_audit_log` در همان transaction | ✅ |
| measurement record/components | همان | ✅ |
| activity log | همان | ✅ |
| symptom/mood log | همان | ✅ |
| measurement plan + reminder/occurrences | همان | ✅ (rollback با خطای audit) |
| inventory stock event | همان + ledger | ✅ |
| CareTask create/update/assign/complete/cancel/confirm | همان | ✅ |
| consent grant/withdraw | همان | ✅ |
| connection accept/revoke (legacy bridge) | همان | ✅ |
| report/adherence read | audit خواندن (view) | ✅ در مسیر آزموده |
| notification rejection پس از revoke | ثبت دلیل | ✅ |

فیلدهای موجود: `actor_user_id`, `patient/subject` (در متادیتای مسیر)، `action`, `entity_type`, `entity_id`, `created_at`, `correlation/request id` در پاسخ خطا. payload‌ها از دادهٔ بالینی غیرضروری پاک می‌شوند (متن اعلان خنثی؛ snapshot رمزنگاری‌شده).

## ۲. آنچه ثبت نمی‌شود / تعیین‌نشده

| ID | شکاف | وضعیت |
|---|---|---|
| AUDIT-01 | Denial audit در entrypoint احراز هویت (JWT نامعتبر/معلق قبل از رسیدن به سرویس) | OPEN — نیازمند میان‌افزار ثبت denial در لایهٔ guard |
| AUDIT-02 | Denial audit برای همهٔ 403های دامنه (تنها بخشی ثبت می‌شود) | OPEN |
| AUDIT-03 | retention و rotation لاگ حسابرسی | BLOCKED_EXTERNAL_DECISION (DR-03) |
| AUDIT-04 | کنترل دسترسی خواندن audit (پنل ادمین) و export | جزئی؛ نقش/مجوز بررسی شده، سیاست کامل مصوب نیست |
| AUDIT-05 | حذف/دست‌کاری audit توسط کاربر عادی | ✅ هیچ API عمومی برای delete/update وجود ندارد؛ دسترسی DB محدود به نقشهای مجاز |
| AUDIT-06 | permission/consent revision در هر ردیف | جزئی (revision رضایت در سرویس موجود است، در audit همهٔ مسیرها نیست) |

## ۳. اصول

1. Audit حساس باید در همان transaction تغییر داده نوشته شود؛ rollback داده، audit را هم برمی‌گرداند.
2. Denial نباید وابسته به موفقیت transaction کسب‌وکار باشد؛ مسیر مستقل و مقاوم لازم است (پیشنهاد: outbox امن یا جدول denial مستقل با نقش محدود).
3. هیچ PHI کامل در audit ذخیره نمی‌شود؛ شناسه + نوع + نتیجه کافی است.
4. Audit قابل تغییر/حذف از API عمومی نیست.
