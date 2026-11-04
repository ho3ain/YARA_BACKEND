# Care Circle — Open Decisions (Decision Records)

هیچ‌یک از موارد زیر بدون تأیید صاحب تصمیم پیاده‌سازی نشده‌اند؛ رفتار فعلی در همهٔ آن‌ها **fail-closed** است. قالب: ID, Question, Options, Security/Privacy/Integrity implications, Recommendation, Approver, Status.

## DR-01 — Guardian / نمایندهٔ قانونی و بیمار فاقد حساب
- **Question:** آیا و با چه مبنایی می‌توان برای بیمار بدون حساب یا تحت guardianship، رضایت و رابطهٔ دسترسی ساخت؟
- **Options:** (A) ممنوعیت کامل تا زمان حساب واقعی؛ (B) نمایندهٔ قانونی با سند اثبات و ثبت در audit؛ (C) Supporter با دسترسی محدود و بدون رضایت پزشکی.
- **Security:** (B) ریسک جعل هویت و دسترسی به دادهٔ بیمار ناتوان را افزایش می‌دهد؛ (A) امن‌ترین و کم‌کاربردی‌ترین.
- **Privacy:** (B) نیازمند مبنای حقوقی و ثبت رضایت قابل‌اثبات.
- **Integrity:** هر گزینه نباید داده را به حساب اشتباه منتقل کند.
- **Recommendation:** تا تصویب، (A) با مسیر ارجاع پشتیبانی.
- **Approver:** حقوقی + محصول. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-02 — متن و مبنای حقوقی رضایت
- **Question:** کدام متن/نسخهٔ سیاست (`CURRENT_POLICY_VERSION`) و مبنای قانونی برای رضایت رابطه لازم است؟
- **Options:** نسخهٔ فعلی `v1.1` بدون متن رسمی؛ متن حقوقی جدید با نسخهٔ جدید.
- **Recommendation:** نسخهٔ جدید با متن مصوب؛ تا آن زمان هر تغییر permission نیازمند رضایت مجدد (رفتار فعلی).
- **Approver:** حقوقی. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-03 — Retention/حذف Audit و snapshot
- **Question:** مدت نگهداری `audit.medical_audit_log` و snapshot رمزنگاری‌شدهٔ CareTask/کلید idempotency چقدر است و چه کسی اجازهٔ حذف دارد؟
- **Options:** ۷ سال؛ ۱۰ سال؛ سیاست کوتاه‌تر با حذف خودکار.
- **Security:** حذف زودهنگام forensic را از بین می‌برد؛ نگهداری نامحدود ریسک حریم خصوصی.
- **Recommendation:** سیاست نگهداری مصوب + چرخش کلید `MEDICAL_DATA_KEY` و مسیر بازیابی.
- **Approver:** حقوقی/امنیت. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-04 — Reconciliation روابط تکراری/یتیم در migration
- **Question:** در صورت وجود ردیف‌های تکراری/یتیم، کدام ردیف مرجع است و بقیه چه شوند؟
- **Options:** rollback و پاک‌سازی دستی؛ merge با انتخاب قدیمی‌ترین؛ حذف خودکار.
- **Recommendation:** rollback + گزارش به تیم داده؛ هیچ merge خودکار.
- **Approver:** مالک داده. **Status:** OPEN (blocker rollout).

## DR-05 — نقش‌های غیر caregiver در CareTask
- **Question:** آیا پزشک/پشتیبان می‌تواند CareTask بسازد/ببیند؟
- **Options:** فقط caregiver و بیمار؛ افزودن پزشک با مجوز جدید؛ پشتیبان فقط read.
- **Recommendation:** فعلاً فقط caregiver/بیمار (fail-closed).
- **Approver:** محصول. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-06 — معنای انتقال دارو با تمام سوابق
- **Question:** انتقال شامل مالکیت دارو، پلن، موجودی، تاریخچهٔ مصرف، نسخه یا ترکیب آن‌هاست؟
- **Options:** (A) انتقال کامل هویت دارو + همهٔ سوابق با حفظ attribution؛ (B) فقط پلن جدید؛ (C) انتقال با consent دوطرفه.
- **Security:** تغییر سادهٔ `patient_id` مجوز می‌شود برای «دسترسی به تاریخچهٔ بیمار دیگر»؛ بنابراین Feature غیرفعال است.
- **Recommendation:** workflow مستقل با رضایت/مجوز دو سمت، audit اتمیک، حفظ provenance، idempotency و تست race با همهٔ نویسنده‌ها.
- **Approver:** محصول + حقوقی. **Status:** BLOCKED_EXTERNAL_DECISION (قابلیت **غیرفعال**).

## DR-07 — Provider اعلان (Push/SMS/SMTP)
- **Question:** کدام provider و با چه تضمین تحویل/Idempotency؟
- **Options:** provider A/B؛ at-least-once با reconciliation؛ exactly-once اگر provider پشتیبانی کند.
- **Recommendation:** at-least-once + state machine با `UNKNOWN` و reconciliation؛ ادعای exactly-once نشود.
- **Approver:** محصول/زیرساخت. **Status:** BLOCKED_EXTERNAL_PROVIDER.

## DR-08 — Export قانونی دادهٔ بیمار به شخص ثالث
- **Question:** آیا گزارش/CSV می‌تواند به ایمیل/شخص ثالث ارسال شود و با چه مجوزی؟
- **Options:** فقط به ایمیل خود بیمار؛ با مجوز صریح caregiver؛ ممنوع.
- **Recommendation:** فعلاً فقط email تأییدشدهٔ خود صاحب حساب؛ export توسط caregiver مسدود تا تصمیم.
- **Approver:** حقوقی. **Status:** OPEN.

## DR-09 — mood-only (بدون symptom)
- **Question:** آیا کاربر می‌تواند فقط خلق ثبت کند در حالی که مجوز علائم ندارد؟
- **Options:** مجوز `log_mood` مستقل با مسیر مستقل؛ الزام هر دو مجوز (وضع فعلی).
- **Recommendation:** مسیر مستقل mood-only با مجوز مستقل، فقط پس از تأیید محصول.
- **Approver:** محصول. **Status:** OPEN.

---

## DR-10 — دسترسی Admin (L2 health) به جدول‌های محافظت‌شده با RLS
- **Question:** آیا ادمین با `users.health.read` + ثبت `access_reason` باید بتواند رکوردهای `measurement.records` را ببیند؟ سیاست‌های فعلی RLS فقط دو سوژه را مدل می‌کنند: خود بیمار و caregiver داخل Connection زنده.
- **Affected:** `AdminUserDetailService.getUserHealth`، سیاست‌های `measurement_patient_all_v3` / `measurement_caregiver_read_v3`.
- **Status فعلی:** fail-closed. زیر نقش runtime، بخش اندازه‌گیری **withheld** می‌شود و پاسخ صریحاً `measurement_read_policy: DENIED_BY_RLS` برمی‌گرداند؛ هرگز «بیمار داده‌ای ندارد» نمایش داده نمی‌شود.
- **Options:** (A) ادامهٔ deny کامل؛ (B) policy جداگانهٔ break-glass با GUC اختصاصی که فقط سرویس ادمین پس از مجوز و ثبت audit ست می‌کند؛ (C) حذف بخش measurement از پنل ادمین.
- **Security/Privacy:** (B) سطح حمله را گسترش می‌دهد (هر مسیر SQL که GUC را ست کند از RLS عبور می‌کند) اما با audit اجباری قابل کنترل است؛ (A) امن‌ترین.
- **Recommendation:** تا تصمیم رسمی، (A) + نمایش صریح withheld.
- **Approver:** امنیت + محصول. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-11 — Context امنیتی background jobs برای دادهٔ بیمار (RLS-BG-01)
- **Question:** کارهای صف/کران (مثل `MeasurementAlertService`) با چه هویتی باید دادهٔ محافظت‌شدهٔ بیمار را بخوانند؟
- **Affected:** `measurementAlert.processor.ts` → `analyzeRecord()` (اکنون با `RLS_CONTEXT_MISSING` fail-closed است)، هر worker آینده.
- **Options:** (A) context سیستمی محدود و ممیزی‌شده (نقش DB جدا + policy اختصاصی)؛ (B) اجرای کار با هویت سوژه (patient user) فقط برای خواندن؛ (C) حذف مسیر و انجام محاسبه در لحظهٔ ثبت توسط اپ.
- **Security:** (B) خطر impersonation دارد اگر برای نوشتن استفاده شود؛ (A) نیازمند طراحی دقیق و تست نشت است.
- **Recommendation:** (A) با policy محدود به SELECT و audit اجباری؛ تا آن زمان fail-closed.
- **Approver:** امنیت/معماری. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-12 — Retention کلیدهای Idempotency
- **Question:** `api_idempotency_keys` تا چه مدت نگه داشته شود؟
- **Affected:** همهٔ mutationهای کلیددار (measurement, medication, care-task, activity, support).
- **Status فعلی:** بدون انقضا (رشد ذخیره‌سازی؛ ریسک امنیتی مستقیم ندارد چون فقط شناسه‌های غیرحساس ذخیره می‌شوند).
- **Recommendation:** پنجرهٔ نگهداری مصوب (مثلاً ۳۰–۹۰ روز) + job پاک‌سازی؛ هم‌خانوادهٔ DR-03.
- **Approver:** حقوقی/امنیت. **Status:** BLOCKED_EXTERNAL_DECISION.

## DR-13 — مدل خواندن دادهٔ بیمار برای نقش‌های غیر‌caregiver زیر RLS
- **Question:** وقتی RLS روی `medication.patient_medications` فعال است و سیاست‌ها فقط «خود بیمار + caregiver در Connection زنده + context سیستمی نام‌دار» را می‌شناسند، پزشک/داروساز/پشتیبانی/ادمین چگونه باید همان حداقلی را بخوانند که مجوز محصولی‌شان (AuthorizationPolicyService / SupportAccessPolicy / admin L2) قبلاً تأیید کرده است؟
- **Affected:** `DoctorPatientsService` (شمارش پلن L1)، `PharmacyDashboardService` (نام دارو در صف refill)، `SupportCustomerContextService`، `AdminUserDetailService`، `ContentAudienceEstimateService`، `ContentAudienceSubjectService`، `ProgressAggregationService`، `ReportAccessService`.
- **Status فعلی (fail-closed، بدون تصمیم جعلی):**
  - `admin-health` / `support-customer` / `medication-worker` / `content-targeting` / `report-aggregation` / `catalog-maintenance`: contextهای سیستمی **نام‌دار و فقط-SELECT** که فقط کد سرور می‌تواند ست کند؛ در migration `1799600000000` به‌صورت allow-list در SQL تکرار شده‌اند و نام ناشناس هیچ policy‌ای را match نمی‌کند.
  - پزشک: هیچ context اختصاصی ندارد → شمارش پلن به‌جای «۰» مقدار `null` با `policy: DENIED_BY_RLS` برمی‌گرداند؛ مقدار صفر هرگز به‌عنوان واقعیت بالینی نمایش داده نمی‌شود.
- **Options:**
  - (A) ادامهٔ وضع فعلی: contextهای نام‌دار فقط‌خواندنی برای نقش‌های عملیاتی، پزشک fail-closed.
  - (B) افزودن policy اختصاصی «care provider در Connection زنده با نوع doctor و permission مشخص» — نیازمند تصمیم محصول/امنیت دربارهٔ دامنهٔ داده‌ای که پزشک می‌بیند.
  - (C) افزودن context نام‌دار `doctor-care` — ساده‌ترین از نظر کد، ولی سطح دسترسی را از یک رابطهٔ واقعی جدا می‌کند و توصیه نمی‌شود.
- **Security:** (B) هم‌راستا با مدل «Connection تنها مرجع رابطه» است؛ (C) کمترین اصطکاک ولی ضعیف‌ترین توجیه. هر سه حالت باید audit اجباری داشته باشند.
- **Recommendation:** (B) برای پزشک، با permission صریح `view_medication_summary` روی Connection نوع doctor؛ تا آن زمان (A) و نمایش صریح «در دسترس نیست».
- **Approver:** محصول + امنیت. **Status:** BLOCKED_EXTERNAL_DECISION.

## وضعیت وابستگی‌ها (به‌روزرسانی ۲۰۲۶-۱۱-۰۴)
- `nodemailer` از 9.1.1 به **10.3.1** ارتقا یافت؛ سه advisory از نوع High بسته شد.
- `multer` از 2.4.0 به **2.5.0** با `overrides` در `package.json` (چون `@nestjs/platform-express@11.2.8` نسخه را exact پین کرده است)؛ advisory از طریق آن هم بسته شد.
- `@nestjs/platform-express` روی 11.2.8 ماند؛ ارتقا به Nest 12 یک major فریم‌ورک است و انجام نشد.
- نتیجهٔ `npm audit`: **high 0 / critical 0** (low 3، moderate 37، همه transitive بدون fix).
