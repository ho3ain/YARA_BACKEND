# گزارش نهایی: یادآور دارویی Offline-First

تاریخ گزارش: 2026-10-27
وضعیت کد: تکمیل‌شده در working tree، بدون commit و بدون push

## ۱) حکم نهایی

پیاده‌سازی کد و راستی‌آزمایی خودکار این مرحله تکمیل شده است. یادآور دارویی دیگر صرفاً یک درخواست در صف شبکه نیست: پیش از هر ادعای موفقیت، رکورد کامل روی دستگاه ذخیره می‌شود و همان رکورد در Today، Treatment، جزئیات دارو، موتور وقوع و اعلان محلی قابل استفاده است.

**حکم انتشار:** آمادهٔ QA داخلی و بتای محدود، مشروط به اجرای migration روی دیتابیس staging و انجام تست روی دستگاه واقعی/development build. با توجه به نبود دستگاه و staging احراز‌شده در محیط فعلی، ادعای «production-ready قطعی» یا «تحویل تضمینی اعلان» انجام نمی‌شود.

## ۲) وضعیت Git

- App: `main@c343466c209a7fafb3f24be6f49c3251f5790175`
- Backend: `main@b20b20991c8a14bc45cbdbfce77844f663db7181`
- هیچ commit، push، reset، stash یا discard در این مرحله انجام نشده است.
- تغییرات قبلی Wizard و پوشهٔ untracked قبلی `docs/audit/` حفظ شده‌اند.
- App: ۳۳ فایل tracked تغییرکرده و ۱۶ فایل کد/تست جدید، جدا از اسناد audit قبلی.
- Backend: ۲۳ فایل tracked تغییرکرده و یک migration جدید، جدا از اسناد audit قبلی.

## ۳) رفتار نهایی در اپ

### ذخیرهٔ محلی واقعی

- رکورد local-first با schema version، شناسهٔ محلی پایدار، `ownerUserId`، subject بیمار، draft کامل Wizard، submission استاندارد، timezone ثبت‌شده، revision و وضعیت‌های جداگانهٔ چرخهٔ حیات و sync در `expo-secure-store` ذخیره می‌شود.
- چرخهٔ حیات (`active`/`cancelled`) از وضعیت همگام‌سازی (`pending`/`syncing`/`synced`/`retryable_failure`/`permanent_failure`/`conflict`/`local_only_cancelled`) جداست.
- هر mutation ابتدا روی storage نوشته و فقط پس از موفقیت در state نمایش داده می‌شود. اگر persistence شکست بخورد، اپ ادعای «ذخیره شد» نمی‌کند.
- رکورد بر اساس حساب کاربری جدا می‌شود؛ هنگام خروج از حساب یا نبود owner، رکوردهای حساب دیگر نمایش یا sync نمی‌شوند.

### ساخت، ویرایش و لغو آفلاین

- Review ابتدا رکورد محلی را durable ذخیره می‌کند و بعد اعلان و sync را مستقل اجرا می‌کند.
- ساخت آفلاین قبل از sync در Today و Treatment دیده می‌شود.
- ویرایش از جزئیات دارو، draft همان رکورد را باز می‌کند و revision جدید می‌سازد؛ شناسه‌های client و attempt root ثابت می‌مانند.
- لغو ابتدا روی دستگاه اعمال و اعلان‌های آینده prune می‌شوند. اگر رکورد قبلاً به سرور رسیده باشد یا احتمال lost response وجود داشته باشد، لغو سروری نیز در sync انجام می‌شود.
- complete/skip/edit روی occurrence محلی در خود رکورد ذخیره می‌شود و بعد از ساخت plan سروری، با occurrence متناظر reconcile می‌شود.

### Today و Treatment

- Today occurrenceهای محلی را با دادهٔ سرور merge می‌کند و twin محلیِ occurrence سروری را حذف می‌کند.
- خطا یا loading شبکه، دوزهای محلی موجود را پشت صفحهٔ خطا پنهان نمی‌کند.
- Treatment داروهای فعالِ هنوز syncنشده را با وضعیت sync و دوز بعدی نشان می‌دهد.
- جزئیات دارو برای رکورد محلی شامل زمان‌بندی، دوزهای بعدی، وضعیت sync، خطای sync، وضعیت اعلان، موجودی، ویرایش، تلاش مجدد و لغو است.
- جزئیات occurrence محلی از روی شناسهٔ قطعی آن، روز درست را پیدا می‌کند و فیلدها پس از hydration نیز درست seed می‌شوند.

### همگام‌سازی

ترتیب sync وابستگی‌محور است:

1. PatientMedication
2. MedicationPlan
3. Inventory در صورت فعال بودن
4. actionهای occurrence که پیش از sync ثبت شده‌اند

ویژگی‌های کلیدی:

- شناسه‌های پایدار `client_id` برای PatientMedication و Plan.
- کلید Idempotency مجزا برای هر endpoint و revision.
- ذخیرهٔ server ID و revision هر مرحله بلافاصله پس از موفقیت همان مرحله؛ retry مرحلهٔ موفق را دوباره نمی‌سازد.
- backoff محدود و تفکیک خطای transient، validation/permanent، auth، not-found و conflict.
- قبل از PATCH پلن syncشده، نسخهٔ فعلی سرور خوانده می‌شود. اگر schedule روی دستگاه/حساب دیگری تغییر کرده باشد، رکورد وارد `conflict` می‌شود و blind last-write-wins انجام نمی‌شود.
- اگر action یک دوز هنوز با occurrence سروری match نشده باشد، رکورد به‌اشتباه `synced` اعلام نمی‌شود.
- sync در bootstrap اپ، reconnect، بازگشت به foreground و Today اجرا می‌شود و single-flight است.

## ۴) معنای زمان‌بندی

- یک موتور محلی واحد و bounded برای Today، اعلان و preview آفلاین استفاده می‌شود.
- حالت‌های once/twice/multiple daily با زمان‌های صریح و مرتب ساخته می‌شوند.
- specific-days بر اساس ISO weekday و cyclic با ON/OFF مستقل ۱ تا ۳۶۵۰ روز کار می‌کند؛ مجموع چرخه به عدد ثابتی تحمیل نمی‌شود.
- interval ساعتی بر اساس elapsed time و interval روزانه/ماهانه بر اساس wall-clock در timezone برنامه محاسبه می‌شود.
- interval ماهانه از anchor اصلی محاسبه می‌شود: ۳۱ ژانویه ← ۲۸ فوریه ← ۳۱ مارس ← ۳۰ آوریل ← ۳۱ مه.
- DST spring-forward و fall-back با سیاست سازگار با Luxon پوشش داده شده است.
- AS_NEEDED هیچ occurrence زمان‌بندی‌شده‌ای تولید نمی‌کند.
- `end_date` در Backend و موتور محلی «شامل کل روز پایان» است؛ یعنی دوزهای تمام آن روز محلی معتبرند و پس از آن occurrence ساخته نمی‌شود.
- timezone هنگام ساخت از preview معتبر Backend، یا timezone معتبر تنظیمات، یا timezone دستگاه گرفته می‌شود و در رکورد ثبت می‌گردد. تغییر timezone گوشی به‌تنهایی schedule را بی‌صدا reinterpret نمی‌کند.

## ۵) اعلان و حریم خصوصی

- اعلان‌های pre-sync از همان pipeline موجود و سقف محافظه‌کارانهٔ ۶۰ request استفاده می‌کنند؛ scheduler دوم ساخته نشده است.
- در reconcile فقط محلی، اعلان‌های سروری موجود روی OS شمرده و reserve می‌شوند تا مجموع از بودجه عبور نکند.
- prune محلی فقط identifierهای local را حذف می‌کند و اعلان سروریِ قابل مشاهده نبودن در حالت آفلاین را پاک نمی‌کند.
- وضعیت‌هایی مانند `permission_denied`، `unavailable` و `failed` صادقانه در رکورد ذخیره می‌شوند.
- فقط occurrenceهایی که واقعاً در بودجهٔ OS قرار گرفته‌اند مبنای وضعیت `scheduled` هستند.
- تنظیم پنهان‌کردن نام دارو و کانال/صدای موجود رعایت می‌شود.
- هنگام logout، همهٔ اعلان‌های reminder مسلح روی دستگاه لغو می‌شوند تا در دستگاه مشترک برای حساب خارج‌شده firing ادامه پیدا نکند. پس از ورود همان حساب، برنامه دوباره reconcile می‌شود.
- هیچ‌جا تحویل اعلان توسط سیستم‌عامل تضمین نشده است؛ battery policy، permission و محدودیت runtime همچنان مؤثرند. در Expo Go وضعیت unavailable گزارش می‌شود.

## ۶) تغییرات Backend

### هویت پایدار و replay-safe

- `client_id` اختیاری و UUID به DTO و entityهای PatientMedication و MedicationPlan اضافه شد.
- migration زیر ستون‌ها و partial unique indexها را اضافه می‌کند:
  - `src/migrations/1798100000000-AddMedicationClientIds.ts`
  - PatientMedication: یکتایی `(patient_id, client_id)` برای مقادیر non-null
  - MedicationPlan: یکتایی `(client_id)` برای مقادیر non-null
- replay برای همان بیمار/دارو رکورد اصلی را برمی‌گرداند و reminder sync را برای repair دوباره اجرا می‌کند.
- استفاده از `client_id` متعلق به بیمار یا PatientMedication دیگر conflict است.
- race روی unique index به lookup مجدد و همان رکورد اصلی ختم می‌شود.

### قرارداد و چرخهٔ پلن

- OpenAPI برای `client_id` در request/response و فیلدهای واقعی Preview از جمله `cycle_on_days`، `cycle_off_days`، `start_date`، `end_date` و dose هم‌راستا شد.
- `end_date` که قبلاً فقط در Plan ذخیره می‌شد، اکنون به `end_at` در reminder schedule نگاشت می‌شود و Preview و generation واقعی هر دو آن را رعایت می‌کنند.
- `end_date < start_date` پیش از persistence با خطای validation رد می‌شود.
- soft-delete یا غیرفعال‌سازی PatientMedication، reminder همهٔ پلن‌های متصل را لغو می‌کند. فعال‌سازی مجدد همان پلن‌ها را از مسیر canonical resync می‌کند؛ PRN همچنان scheduled reminder نمی‌سازد.
- حذف Plan مانند قبل reminder و occurrenceهای آینده را لغو می‌کند.

## ۷) نقص‌های مهمی که در بازبینی پیدا و اصلاح شدند

1. مسیر قبلی «queued request» بود و یادآور پیش از sync در read modelها قابل استفاده نبود.
2. هویت domain-level پایدار برای replay ساخت دارو و پلن وجود نداشت.
3. خطای شبکه در Today می‌توانست رکورد محلی موجود را پشت ErrorState پنهان کند.
4. action دوزی که با occurrence سروری match نشده بود ممکن بود باعث ادعای sync کامل شود.
5. بودجهٔ ۶۰ اعلان در حالت local-only، requestهای سروری موجود روی OS را حساب نمی‌کرد.
6. وضعیت `scheduled` ممکن بود برای occurrence خارج از بودجه هم ثبت شود.
7. صفحهٔ جزئیات occurrence پس از hydration دیرهنگام، زمان/دوز/یادداشت را seed نمی‌کرد و occurrence روز آینده را پیدا نمی‌کرد.
8. اعلان‌های مسلح پس از logout روی دستگاه مشترک باقی می‌ماندند.
9. `end_date` پلن در Backend به موتور reminder نمی‌رسید.
10. غیرفعال‌کردن PatientMedication reminder پلن‌های متصل را متوقف نمی‌کرد.

## ۸) نتایج تست و گیت‌ها

### App

- Jest کامل: **۱۴۰ از ۱۴۰ suite** و **۱۲۲۴ از ۱۲۲۴ test** موفق.
- TypeScript: `npm run typecheck` موفق.
- Android export: موفق؛ ۴۲۳۸ module و bundle حدود ۸٫۸MB در خروجی موقت ساخته شد.
- Lint: **۲۷۱ problem (۶۴ error، ۲۰۷ warning)**؛ دقیقاً همان baseline قبلی و بدون افزایش از این تغییرات. بنابراین lint کلی App «پاس» اعلام نمی‌شود.

تست‌های هدفمند جدید/به‌روزشده شامل موتور occurrence، persistence و restart، isolation حساب، edit/cancel، staged sync، partial success، conflict، occurrence action، notification budget/pruning، Today آفلاین، occurrence detail و Review local-first هستند.

### Backend

- Jest کامل: **۱۷۳ suite موفق، ۲ suite skipped** از ۱۷۵؛ **۱۳۸۵ test موفق، ۱۲ skipped** از ۱۳۹۷.
- Build: `npm run build` موفق.
- OpenAPI: `npm run openapi:check` موفق؛ ۰ error و ۲۸۴ warning کلی. اعتبارسنجی مسیرها: ۲۹۰ مسیر کد، ۲۹۱ مسیر spec، و ۰ undocumented/deprecated/method mismatch.
- YAML نیز parse و وجود `client_id` و Preview `end_date` در schemaها بررسی شد.
- `npx tsc --noEmit` هنوز با **۲۴ خطای pre-existing** fail است؛ از جمله نبود `src/openapi-minimal.module` و چند ناسازگاری قدیمی در specها. خطای جدیدی از production code این مرحله در فهرست دیده نشد.
- اسکریپت `npm run lint` بک‌اند `--fix` دارد و برای جلوگیری از تغییر فایل‌های نامرتبط اجرا نشد. اجرای مستقیم ESLint بدون fix روی مجموعهٔ فایل‌های تغییرکرده ۱۹۷ problem عمدتاً pre-existing در spec/format نشان داد؛ پس lint بک‌اند نیز clean اعلام نمی‌شود.

### مواردی که واقعاً اجرا نشدند

- migration روی PostgreSQL واقعی/staging اجرا نشده است؛ در sandbox دیتابیس و credential معتبر در دسترس نبود.
- تست staging احراز‌شده انجام نشده است.
- تست فیزیکی اعلان انجام نشده است؛ `adb` و emulator در sandbox نصب نیستند و دستگاه واقعی متصل نیست.
- generator فعلی OpenAPI به فایل غایب `scripts/generate-openapi-spec.ts` و ماژول غایب `src/openapi-minimal.module` وابسته است؛ موفقیت generator ادعا نمی‌شود. YAML دستی هم‌راستا و با checkهای موجود validate شد.

## ۹) ریسک‌ها و محدودیت‌های باقی‌مانده

- پیش از انتشار باید migration در staging اجرا و endpointها با دیتابیس واقعی smoke-test شوند.
- اعلان باید روی development build واقعی Android/iOS، با permission مجاز و ردشده، reboot، تغییر ساعت/timezone و battery restrictions بررسی شود.
- اگر کاربر آفلاین برای دارویی رکورد بسازد که از قبل روی سرور PatientMedication فعال دارد، sync می‌تواند conflict بدهد؛ رکورد محلی حفظ و conflict صریح می‌شود، اما merge خودکار انجام نمی‌شود.
- SecureStore تراکنش چندکلیدی اتمیک ندارد. mutationها serialize و record قبل از index نوشته می‌شوند؛ failure در index باعث ادعای موفقیت نمی‌شود، اما تست وقفهٔ واقعی پروسه روی دستگاه هنوز لازم است.
- بدهی lint اپ و TypeScript/ESLint بک‌اند باید در تسک جدا و بدون suppression گسترده پاک‌سازی شود.

## ۱۰) چک‌لیست QA دستی پیش از بتا

- [ ] اجرای migration در staging و بررسی دو ستون و دو partial unique index.
- [ ] ساخت یادآور در airplane mode؛ مشاهده در Today و Treatment؛ بستن و بازکردن اپ و reboot گوشی.
- [ ] complete و skip دوز محلی در حالت آفلاین؛ آنلاین‌شدن و بررسی اینکه action روی occurrence سروری درست اعمال شود.
- [ ] ویرایش زمان و لغو یادآور محلی؛ اطمینان از حذف اعلان قدیمی و نبود firing در زمان قبلی.
- [ ] قطع شبکه بعد از ساخت PatientMedication و قبل از Plan؛ reconnect و بررسی نبود رکورد تکراری.
- [ ] ساخت روی دستگاه A، ویرایش schedule روی دستگاه B، تلاش sync ویرایش قدیمی از A و مشاهدهٔ conflict بدون overwrite.
- [ ] خروج از حساب و ورود حساب دیگر روی همان گوشی؛ نبود رکورد/اعلان حساب قبلی.
- [ ] رد permission اعلان، فعال‌کردن دوباره از تنظیمات سیستم و بازگشت به اپ.
- [ ] بررسی interval ماهانه با anchor روز ۳۱، cyclic مرزی، specific-days و DST در timezone مقصد.
- [ ] بررسی پلن دارای `end_date` در Preview، Today سروری و اعلان‌ها.
- [ ] تست روی development build واقعی، نه Expo Go، در Android و iOS.

## ۱۱) فایل‌های اصلی

### App

- `src/features/reminder/local/localMedicationReminder.types.ts`
- `src/features/reminder/local/localMedicationReminderStore.ts`
- `src/features/reminder/local/localMedicationReminderSync.ts`
- `src/features/reminder/local/localMedicationOccurrenceView.ts`
- `src/features/reminder/local/localMedicationNotifications.ts`
- `src/features/reminder/engine/localMedicationOccurrences.ts`
- `src/features/reminder/screens/medication/MedicationWizardReviewScreen.tsx`
- `src/features/today/hooks/useReminders.ts`
- `src/features/today/screens/TodayScreen.tsx`
- `src/features/today/screens/ReminderOccurrenceDetailScreen.tsx`
- `src/features/treatment/screens/TreatmentScreen.tsx`
- `src/features/treatment/screens/MedicationDetailScreen.tsx`
- `src/app/offline/localNotifications.ts`
- `src/app/offline/useOfflineSync.ts`
- `src/app/AppBootstrap.tsx`

### Backend

- `src/migrations/1798100000000-AddMedicationClientIds.ts`
- `src/entities/medication/patient-medication.entity.ts`
- `src/entities/medication/medication-plan.entity.ts`
- `src/modules/medication/services/patientMedication.service.ts`
- `src/modules/medication/services/medicationPlan.service.ts`
- `src/modules/medication/services/medicationPlanPreview.service.ts`
- `src/modules/medication/services/medicationPlanReminderSync.service.ts`
- `src/modules/medication/contracts/medication-plan-reminder.mapper.ts`
- `openapi/openapi-v1.yaml`

## ۱۲) نتیجه

از نظر کد، قرارداد و تست خودکار، تسک Offline-First Medication Reminders تکمیل شده و در working tree آمادهٔ review است. گام بعدی انتشار، اجرای migration در staging و QA دستگاه واقعی است؛ تا آن زمان برچسب درست **«آمادهٔ QA/بتای محدود»** است، نه production-ready نهایی.
