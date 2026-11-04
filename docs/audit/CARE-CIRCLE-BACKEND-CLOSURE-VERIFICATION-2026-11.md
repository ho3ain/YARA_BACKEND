# Yara Care Circle — Backend Closure & Verification

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**دامنه:** فقط `YARA_BACKEND`، بدون deploy، commit، push یا تغییر داده واقعی
**وضعیت نهایی: `BACKEND FOUNDATION INCOMPLETE`**

این وضعیت عمداً محافظه‌کارانه است: قابلیت‌های مهم پیاده‌سازی و بخشی با HTTP و PostgreSQL واقعی اثبات شده‌اند، اما تمام مسیرهای P0، رقابت‌های revoke و ممیزی تراکنشی هنوز پوشش ندارند. سبز بودن چند تست منتخب به معنی بسته‌شدن کل مأموریت نیست.

## خلاصهٔ قابلیت‌ها و شواهد

| اولویت و موضوع | تغییر انجام‌شده و شواهد | وضعیت و محدودیت |
|---|---|---|
| P0 گزارش و adherence | دو endpoint مستقل subject-scoped؛ مجوزهای `view_reports` و `view_adherence` مستقل؛ گزارش جدید با قفل رابطه/رضایت تا پایان read و audit؛ آزمون HTTP شخص ثالث، بیمار دیگر، tampering، مجوزها و race با revoke. | **بخشی اثبات شده**. فقط intake و خلاصه adherence در گزارش جدید هستند؛ ورودی device/imported و همه report/adherenceهای legacy و race آنها اثبات نشده‌اند. |
| P0 رضایت هر رابطه | `relationship_consents` با subject/actor/relationship، نسخه، revision، snapshot و grant/withdraw؛ مجوز جاری Connection و snapshot هر دو لازم‌اند. آزمون دو caregiver، withdrawal مستقل، تغییر مجوز و ایجاد مجدد رابطه با رضایت جدید. | **بخشی اثبات شده**. بیمار بدون حساب subject fail-closed است؛ مدل رضایت ولی/نماینده قانونی وجود ندارد. migration به روابط قدیمی consent جعلی نمی‌دهد. |
| P0 لغو آفلاین | برای intake، measurement record، activity log، symptom/mood log و CareTask create، هویت، رابطه، رضایت و مجوز هنگام write و replay دوباره بررسی می‌شوند. intake/measurement در race revoke آزموده شدند؛ خطای عدم دسترسی در مسیرهای آزموده `retryable: false` دارد. | **ناتمام**. همهٔ plan/inventory/legacy/syncها و انواع race آزموده یا اتمیک نشده‌اند. `ConnectionSyncValidationService` caller اجرایی ندارد؛ وجود آن به‌تنهایی اثبات enforce نیست. |
| P0 اعلان و outbox | permission دریافت مستقل، revalidation هنگام dispatch و inbox، متن خارجی سلامت‌-خنثی، وضعیت شکست واقعی برای provider غیرفعال؛ HTTP/DB و dispatch بعد از revoke آزموده شد. | **بخشی اثبات شده**. Push/SMS provider واقعی وجود ندارد؛ follow-up نوع اجرایی ندارد؛ race هم‌زمان provider/revoke، timeout، crash پس از ارسال و exactly-once در همه کانال‌ها اثبات نشده است. |
| P0 درمان | controllerها و ownership مسیرهای اصلی بازبینی شدند؛ write/replay ثبت intake، measurement، activity و symptom/mood با قفل رابطه/consent و audit هم‌تراکنشی تقویت شد. خلق و علائم جدا و پیش‌فرض خاموش‌اند. | **ناتمام**. تمام GET/POST/PATCH/DELETE و همهٔ mutationهای plan، موجودی، refill و legacy از نظر race، audit و IDOR به‌صورت HTTP مستقل اثبات نشده‌اند؛ برخی هنوز فقط قبل از mutation authorization می‌شوند. |
| P1 Connection و legacy | Connection مرجع مجوز است؛ PatientCaregiver projection سازگاری است. رد revoked/expired با legacy فعال، duplicate، rollback خطای legacy و عدم احیای consent قدیمی آزموده شد. | **بخشی اثبات شده**. مسیر legacy بلااستفاده‌ای که مستقیماً projection می‌خواند همچنان در کد موجود است؛ همه مصرف‌کننده‌ها و داده‌های واقعی نیازمند ممیزی پیش از rollout هستند. |
| P1 inheritance | ماتریس مستقل تمام مقادیر enum × تمام مجوزهای موردنیاز آزموده شد؛ فقط ارث‌های همان حوزه و mapping صریح legacy مجازند. | **قرارداد ایستا اثبات شده**؛ اثبات تمام controllerها و سازگاری معنایی همه مسیرها همچنان باقی است. جدول کامل در سند معماری. |
| P1 CareTask و audit | ایجاد task با کلید و fingerprint، row lock، authorization، audit تراکنشی و تأیید واقعی بیمار؛ رقابت complete/cancel و تغییر task پس از تأیید آزموده شد. | **بخشی اثبات شده**. همه mutationها idempotency-key ندارند؛ deadlock assignment متقابل، تمام ownershipها و rollback تمام عملیات هنوز به‌طور مستقل اثبات نشده‌اند. |

## خروجی واقعی ابزارها

همه آزمون‌های DB در PostgreSQL محلی آزمایشی و Redis محلی اجرا شدند. «Skipped» موفقیت نیست.

| اجرای مستقل | نتیجه واقعی |
|---|---|
| `npm run build` | موفق؛ آخرین build پس از تغییر گزارش موفق بود. |
| `npx tsc --noEmit --pretty false` | **ناموفق: ۳۶ خطای TypeScript**؛ baseline آغاز مأموریت ۱۰۸ خطا داشت. هر ۳۶ مورد باقی‌مانده با امضای خطای baseline تطابق دارد؛ از جمله module گمشده OpenAPI و خطاهای نوع در تست‌ها. |
| `npm test -- --runInBand` | **۱۹۹ suite و ۱۶۲۰ تست موفق؛ ۵ suite و ۱۶ تست skipped**، بدون failure. |
| E2E Care Circle با JWT/HTTP/PostgreSQL | **۳۲/۳۲ موفق**؛ `test/care-circle-revocation-sync.e2e-spec.ts`. این عدد همه routeهای درمان را پوشش نمی‌دهد. |
| migration روی داده legacy آزمایشی | **۳/۳ موفق**؛ duplicate rollback، bridge، منع consent جعلی/احیای revoked و rollback ایمن. |
| migration baseline روی DB خالی دیگر | **۵/۵ موفق**؛ زنجیره کامل ۶۲ migration، اجرای مجدد بدون تغییر و boot واقعی با `DB_SYNCHRONIZE=false`. |
| integration عملیات با PostgreSQL/Redis | **۲۴/۲۴ موفق** پس از رفع یک خطای واقعی escape در جست‌وجوی admin و اصلاح fixture ناقص با assertions قوی‌تر. |
| lint بدون `--fix` | **ناموفق: ۷۳۱۳ error و ۴۱۴ warning**. baseline: ۶۷۴۱ error و ۳۲۶ warning؛ همچنان نیازمند اصلاح است و رشد مشکلات پنهان نمی‌شود. |
| E2E گسترده | اجرای مشترک **تکمیل نشد و `Killed` شد**. سپس هر ۱۹ suite جداگانه اجرا شد: جمع دستی **۱۵ suite موفق، ۴ suite ناموفق؛ ۲۲۳ تست موفق و ۸ تست ناموفق از ۲۳۱**. ۱۵ suite غیر Care Circle/operations/baseline/legacy هر کدام در clone تازه اجرا شدند؛ جزئیات و زمان‌بندی در گزارش امنیتی. این عدد خروجی یک اجرای یکپارچه Jest نیست. |

لاگ‌های خام اجرای فعلی در `/tmp/yara-care-*` فقط شواهد موقت‌اند و ممکن است در snapshot باقی نمانند. نام suiteها، خروجی و دستورهای بازتولید در [گزارش تست](CARE-CIRCLE-BACKEND-SECURITY-TEST-REPORT-2026-11.md) آمده‌اند. نتیجهٔ suite ناتمام یا skipped موفق محسوب نشده است.

## مهم‌ترین کارهای باقی‌مانده پیش از هر ادعای آمادگی

1. تمام routeهای درمان و sync/legacy را با جدول actor/subject/permission، مالکیت ID، write/read، idempotency و audit تکمیل و با HTTP واقعی مثبت/منفی آزمون کنید. به‌خصوص planهای دارو، measurement، activity و symptom، inventory و refill هنوز در برابر race revoke اثبات نشده‌اند.
2. تصمیم مشخص برای اتمی‌بودن read/write، derived side effects و audit در همه عملیات؛ افزودن تست‌های rollback و race در هر حوزه، نه صرفاً چند نمونه.
3. رفع چهار suite شکست‌خورده E2E، رسیدگی به ناتمام‌ماندن اجرای مشترک و حذف وابستگی تست‌ها به دادهٔ باقی‌مانده از suite دیگر؛ پس از آن، یک اجرای یکپارچه پایدار لازم است.
4. رفع مستقل typecheck و lint بدون خاموش‌کردن rule یا حذف/تضعیف تست؛ سازوکار پایدار CI برای PostgreSQL/Redis آزمایشی.
5. طراحی و اثبات provider واقعی، timeout، retry، crash recovery و race اعلان با revoke؛ تصریح حد و مرز ضمانت ارسال در شبکه.
6. تصمیم حقوقی/محصولی درباره subject بدون حساب و نماینده قانونی، متن consent و migration/rollout مجددرضایت؛ پیش از اجرای هر migration واقعی، از داده واقعی نسخه پشتیبان و برنامه rollback بررسی‌شده لازم است.
7. تکمیل idempotency برای mutationهای دیگر CareTask، سیاست deadlock و audit همه مشاهده‌های حساس؛ آزمون خارجی امنیت، حریم خصوصی و صحت داده.

## اسناد مرتبط

- [معماری و جدول کامل مجوزها](CARE-CIRCLE-BACKEND-FINAL-ARCHITECTURE-2026-11.md)
- [گزارش تغییرات](CARE-CIRCLE-BACKEND-IMPLEMENTATION-REPORT-2026-11.md)
- [گزارش تست و بازتولید](CARE-CIRCLE-BACKEND-SECURITY-TEST-REPORT-2026-11.md)
- [قرارداد موقت integration](CARE-CIRCLE-BACKEND-APP-INTEGRATION-CONTRACT-2026-11.md)
- [کارهای باقی‌مانده](CARE-CIRCLE-BACKEND-REMAINING-WORK-2026-11.md)
