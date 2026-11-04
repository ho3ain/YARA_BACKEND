# کارهای باز Care Circle

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**وضعیت: `BACKEND FOUNDATION INCOMPLETE`**

## P0 — مسدودکننده

1. **ممیزی کامل درمان:** همه GET/POST/PATCH/DELETE موجود در medication (دارو، plan، intake، inventory، refill)، measurement، activity و symptom/mood را مسیر به مسیر با actor/subject/permission و مالکیت تمام IDهای تو در تو ثبت کنید. برای self، caregiver مجاز/فاقد مجوز، ثالث، بیمار دیگر، revoked، expired، withdrawal و tampering آزمون واقعی HTTP بسازید. محدودیت scope شامل endpointهایی که وجود ندارند نیست: صریحاً فقدان آنها را ثبت کنید.
2. **Offline/revocation:** برای تمام write/replay و مسیرهای legacy، permission جاری و consent را داخل همان تراکنش write/replay مجدداً بررسی و ترتیب race با revoke را با قفل، محدودیت زمانی و آزمون ثابت کنید. planهای medication/measurement/activity/symptom، inventory/refill و side effectهای reminder هنوز نمونه‌های مهم ناتمام‌اند. لاگ denial باید reason و non-retryable بودن را مشخص کند. `ConnectionSyncValidationService` بدون caller را مدرک enforce نشمارید.
3. **گزارش و provenance:** تمام گزارش‌ها و endpointهای legacy adherence/progress را از نظر scope، permission مستقل، race و audit بررسی کنید. جریان device/import و ثبت قابل اعتماد زمان event/record/sync را طراحی و آزمایش کنید؛ مقدار ناشناخته قدیمی نباید با حدس پر شود.
4. **Notification/outbox:** provider واقعی، timeout، race واقعی dispatch/revoke برای همه کانال‌ها، crash پس از پذیرش provider، retry/backoff، duplicate delivery و semantics صریح at-least-once/exactly-once را اثبات کنید. اثر قفل DB در فراخوانی شبکه را ارزیابی کنید. `receive_followups` فعلاً مسیر تحویل اجرایی ندارد.
5. **Consent و migration:** برای subject بدون حساب تصمیم قانونی و طراحی guardian لازم است. rollout رضایت صریح برای legacy، بازبینی متن/نسخه، تطبیق schema واقعی و duplicateها، backup و rollback امن باید پیش از اجرای migration در هر محیط واقعی تصویب شود. هیچ consent تاریخی نباید جعل شود.

## P1 — تکمیل و اثبات

6. تمام خواننده‌های legacy، از جمله `measurement/services/caregiverAccess.service.ts` که caller runtime برای آن یافت نشده، ممیزی یا حذف ایمن شوند؛ Connection باید مرجع واحد بماند. خطا و rollback تمام شاخه‌های Connection/invite/audit، نه فقط نمونه‌های آزموده، تست شود.
7. CareTask: پوشش کامل create/list/get/update/assign/complete/cancel/confirm، مالکیت occurrence و assignment، idempotency mutationهای بعد از create، رقابت و سیاست retry deadlock؛ اثبات audit اتمیک هر حالت. write برای نقش‌های غیر-caregiver که در قفل فعلی fail-closed می‌شوند نیازمند قرارداد و آزمون جداست.
8. audit مشاهده حساس تمام حوزه‌ها و همه mutationها را تکمیل کنید. audit denial بعد از rollback، retention و عدم ذخیره داده سلامت اضافه باید مشخص و آزموده شود.
9. ماتریس inheritance کنونی را با الزامات محصول و همه routeهای واقعی تطبیق دهید. ارث هیچ مجوزی به report/adherence/receive/profile یا حوزه دیگر بدون تصمیم صریح مجاز نیست.

## گیت‌های کیفیت

10. ۳۶ خطای باقی‌مانده typecheck را بدون خاموش‌کردن تست‌ها برطرف کنید؛ ماژول OpenAPI گمشده، نوع‌های fixture و API TypeORM جزو آنها هستند. lint سراسری ۷۳۱۳ error/۴۱۴ warning دارد و نسبت به baseline رشد کرده است.
11. E2E گسترده را با DB مجزای هر suite و cleanup قابل اتکا بازطراحی و به‌صورت یکپارچه اجرا کنید؛ در اجرای جداگانه همه ۱۹ suite، ۴ suite ناموفق و در اجرای مشترک پردازه `Killed` در [گزارش تست](CARE-CIRCLE-BACKEND-SECURITY-TEST-REPORT-2026-11.md) ثبت شده‌اند. skippedها، اجراهای متوقف‌شده و provider ساختگی را موفق نشمارید.
12. بعد از بستن همه P0ها، نتایج build، typecheck، Jest، integration، migration، E2E، lint و آزمون امنیت/حریم خصوصی مستقل را با شواهد پایدار تکرار و همین سند و Closure را به‌روزرسانی کنید.

## موارد عمداً خارج از این مأموریت

- هیچ deploy، commit، push، migration روی داده واقعی، تغییر APP/PANEL/WEBSITE یا انتقال داروی همگام‌شده انجام نشد.
- تعیین UI/UX رضایت، مجوز اعلان سمت اپ، حقوق guardian، سیاست محصول برای mood-only و providerها نیازمند تصمیم و تغییر جداگانه است.
