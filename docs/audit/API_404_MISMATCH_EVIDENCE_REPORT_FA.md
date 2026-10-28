# گزارش شواهد ممیزی 404 و ناهم‌خوانی قرارداد API

## وضعیت نهایی

**وضعیت: تأییدشده در سطح کد (Verified at code level)**

این نتیجه فقط بر اساس کد فعلی دو مخزن، استخراج ایستای مسیرها، تست‌های خودکار و چند تست HTTP درون‌پردازه‌ای است. هیچ درخواست Production، اجرای Staging، اتصال به دیتابیس واقعی یا آزمون روی تلفن فیزیکی انجام نشده است؛ بنابراین ادعای «تأیید در Staging» یا «تأیید روی دستگاه» مطرح نمی‌شود.

- مبنای App: `e21a700d4254d5317fec451b638f993509456099`
- مبنای Backend: `e5d2b7c7b8de717f89b9b8774decfbcd5c7b3223`
- Node: `v20.20.2` و npm: `10.8.2`
- هیچ Commit یا Pushای برای این مأموریت انجام نشده است.
- ماتریس کامل مسیرها: `docs/audit/API_404_CONTRACT_MATRIX_FA.md`

## خلاصهٔ اجرایی و روش شمارش

استخراج‌گر ایستا، فراخوانی‌های HTTP در App و Decoratorهای Route در Backend را خوانده و پس از نرمال‌سازی Segmentهای پارامتری، Method/Path هر Call Site را با Handler ثبت‌شده مقایسه کرده است. برای جلوگیری از انتخاب اشتباه در مسیرهای هم‌پوشان، قالبی برنده است که در هر Segment دقیقاً همان Literal/Parameter را داشته باشد؛ مثلاً `/medication/my/plans` با Handler برنامه‌ها و `/medication/my/{id}` با Handler جزئیات دارو متناظر شده است.

| شاخص | نتیجه |
|---|---:|
| Call Siteهای HTTP در App | 132 |
| ترکیب یکتای Method/Path در App | 130 |
| Call Site دارای Handler متناظر ثبت‌شده | 131 |
| Call Site بدون Endpoint لفظی مستقل | 1؛ بازارسال همان Config Axios پس از Refresh Token |
| Routeهای Backend | 357 |
| ترکیب یکتای Method/Path در Backend | 357 |
| Controller دارای Route | 80 |
| نام Controller ثبت‌شده در ماژول‌ها | 81 |
| سطرهای ماتریس قرارداد | 489 = 132 سطر App + 357 سطر Backend |
| جفت‌مسیر Literal/Parameter دارای هم‌پوشانی قالبی | 17 |
| سایه‌اندازی واقعی بین Controllerها که اصلاح شد | 2 |
| جفت‌های هم‌Controller با ترتیب امن Literal قبل از Parameter | 12 |
| هم‌پوشانی صوری بدون تداخل برای شناسهٔ معتبر | 3 مورد در برابر مسیر `adherence` |

تطابق Method/Path به‌تنهایی وجود Resource، مالکیت، اعتبار DTO یا رفتار دیتابیس را اثبات نمی‌کند. به همین دلیل مسیرهای پرریسک علاوه بر ماتریس، با تست سرویس، Hook، صف آفلاین و HTTP درون‌پردازه‌ای بررسی شده‌اند.

## نتیجهٔ اصلی

علت غالب خطاهای مشاهده‌شده «نبودن Route» نبود. بیشتر 404ها از یکی از این وضعیت‌ها می‌آمدند:

1. کاربر وارد شده بود، اما هنوز Patient Profile نداشت و چند Read ضمنیِ Self پشت سر هم همان 404 را تکرار می‌کردند.
2. خطای قطعی 4xx مانند شبکه Retry می‌شد.
3. عملیات قدیمی صف آفلاین بدون مالک مشخص یا با خطای نرمال‌شده‌ای Replay می‌شد که وضعیت HTTP آن خوانده نمی‌شد.
4. درخواست‌های محافظت‌شده پیش از آماده‌شدن Access Token اجرا می‌شدند.
5. دو مسیر Literal در زمان Runtime زیر سایهٔ Route پارامتری Controller دیگری قرار می‌گرفتند.
6. مقدار محیطی App در فایل ردیابی‌شده تکراری/نامعتبر بود و مقصد اشتباه یا Fallback به `localhost` ایجاد می‌کرد.

هیچ Endpoint جعلی ساخته نشد، 404 به‌صورت سراسری نادیده گرفته نشد و برای Resource صریحِ ناموجود یا متعلق به دیگری، معنای عمومی `NOT_FOUND` حفظ شد.

## ماتریس علت ریشه‌ای و اصلاح

| دسته | شواهد و علت ریشه‌ای | اصلاح انجام‌شده |
|---|---|---|
| مقصد و پیکربندی Runtime | مقدار `EXPO_PUBLIC_API_BASE_URL` در `.env` ردیابی‌شده تکراری بود؛ URL نامعتبر می‌توانست App را به Fallback نامناسب ببرد. | فایل به یک مقدار واحد deduplicate شد. مقدار IP همچنان مخصوص محیط توسعه است و هر توسعه‌دهنده باید IP قابل دسترس شبکهٔ خودش را بگذارد. |
| Route گمشده در سطح Template | از 132 Call Site، 131 مورد Handler متناظر داشت. مورد باقی‌مانده Endpoint تازه نیست؛ همان درخواست اولیه پس از Refresh دوباره ارسال می‌شود. | Endpoint مصنوعی ساخته نشد و این مورد در ماتریس جداگانه طبقه‌بندی شد. |
| سایه‌اندازی Runtime مسیر | Nest/Express بر اساس ترتیب ثبت Route تطبیق می‌دهد. `GET /medication/my/plans` پیش‌تر می‌توانست به‌عنوان `patientMedicationId="plans"` گرفته شود؛ `GET /routines/today` نیز می‌توانست Lookup روتین با شناسهٔ `today` شود. | در `MedicationModule` و `RoutineModule`، Controller مسیر Literal پیش از Controller پارامتری ثبت شد و برای هر دو، تست HTTP با ترتیب واقعی Metadata ماژول اضافه شد. |
| نبود پیش‌نیاز Patient Profile | ورود با OTP/Dev Login به‌خودی‌خود Patient نمی‌سازد. Readهای `/reminders/*`، `/medication/my` و Profile بدون Profile، 404 عمومی و تکراری تولید می‌کردند و App نمی‌توانست «پروفایل لازم است» را از «Resource نیست» جدا کند. | Backend برای نبودن Self Patient کد پایدار `PATIENT_PROFILE_REQUIRED` برمی‌گرداند. App وضعیت Self Patient را سه‌حالتهٔ `unknown/present/absent` نگه می‌دارد و فقط وقتی نبودن آن قطعی است Read ضمنی را متوقف می‌کند. |
| Resource صریح ناموجود یا مالکیت | جست‌وجوی Patient با شناسهٔ صریح ناموجود/بیگانه نباید با نبودن Self Profile یکی شود. | این حالت همچنان `404 NOT_FOUND` عمومی است؛ کد جدید فقط برای حل ضمنی Self و `profile/me` استفاده می‌شود. |
| Progress بدون Subject | Persons خطای نبود Subject می‌داد، اما Aggregate و چند Read دیگر همان حل ضمنی را دوباره اجرا می‌کردند. | Dashboard، Layout/Config، Months، Share و Profile Summary تا Resolve شدن شخص واقعی Gate شدند. هنگام بارگذاری، Skeleton دیده می‌شود و تب‌ها پیش از مشخص‌شدن مجوز Subject فعال نمی‌شوند. |
| زمان‌بندی احراز هویت | PIN و Settings می‌توانستند پیش از وجود Access Token درخواست محافظت‌شده بفرستند و خطای مصنوعی بسازند. | Pull تنظیمات حساب و بررسی App Lock بدون Token اجرا نمی‌شوند؛ بررسی PIN به گذار Authenticated منتقل و فراخوانی تکراری Bootstrap حذف شد. |
| Retry تقویت‌کننده | React Query برای بخشی از 4xxهای قطعی نیز Retry می‌کرد؛ در نتیجه یک 404 واقعی چند بار در لاگ دیده می‌شد. | 4xx قطعی Retry نمی‌شود؛ فقط 408 و 429 از این قاعده مستثنا هستند. شبکه و 5xx سیاست Retry محدود قبلی را حفظ می‌کنند. |
| صف آفلاین قدیمی و مالکیت | Operationهای Legacy فاقد Owner بودند و Replay فقط بر اساس اتصال شبکه انجام می‌شد. وضعیت `SalamatError` هم با الگوی قدیمی Axios خوانده نمی‌شد؛ پس بعضی 4xxها بی‌نهایت در صف می‌ماندند. | Operation جدید با `ownerUserId` ساخته می‌شود؛ نمایش و Replay فقط برای همان Owner، در وضعیت Authenticated و با Access Token انجام می‌شود. 4xx قطعی پس از دریافت رأی سرور حذف می‌شود، به‌جز 401/408/429. ساخت Wizard هرگز بی‌صدا حذف نمی‌شود. Operation قدیمی بدون Owner چون مالکیتش قابل اثبات نیست Replay نمی‌شود. |
| همگام‌سازی بادوام دارو | نبود Patient Profile در Sync محلی می‌توانست مانند تعارض نسخهٔ سرور طبقه‌بندی شود. | وضعیت مستقل `patient_profile_required` اضافه شد؛ این حالت Retryپذیر است و رکورد محلی یا ورودی کاربر را از بین نمی‌برد. پیام فارسی اختصاصی نیز برای خطای دارای همین کد استفاده می‌شود. |
| ساخت دوبار Measurement | مسیر Online ثبت Measurement، `createRecord` را دوبار با Idempotency Key متفاوت صدا می‌زد. | اکنون یک Record ساخته و سپس Occurrence کامل می‌شود؛ تست Regression ترتیب و یک‌بارساخته‌شدن را قفل می‌کند. |
| Over-fetch و شناسهٔ محلی/سروری | Medication Detail برای بعضی Routeهای محلی یا غیر دارویی نیز فهرست سرور را خودکار می‌خواند. | Fetch فهرست سرور برای Route محلی/غیر دارویی و وقتی رکورد محلی مرجع است محدود شد؛ شناسهٔ محلی به‌عنوان شناسهٔ سرور ارسال نمی‌شود. |
| DTO و OpenAPI | Query مجاز `patient_id` در `POST /medication/my` و پاسخ کددار نبودن Profile در OpenAPI مستند نبود. | پاسخ reusable به نام `PatientProfileRequired` با مثال `PATIENT_PROFILE_REQUIRED` اضافه و در مسیرهای مرتبط ارجاع شد؛ `patient_id` نیز برای ساخت Medication مستند شد. |
| حریم خصوصی لاگ و پاسخ خطا | URL کامل می‌توانست شناسهٔ بیمار، Share Code یا مقدار Query را در لاگ توسعه و فیلد `path` پاسخ خطا آشکار کند. | App و Backend اکنون Host/Path Template و کلیدهای Query را بدون مقدارها ثبت می‌کنند؛ Segment پویا و مقدار Query به `:value` یا قالب امن تبدیل می‌شود. |
| وضعیت‌های درست محصول | مسیر `/communication` در Backend عمداً Stub با معنای Not Implemented است و App مصرف‌کنندهٔ فعلی آن نیست. Resource صریح ناموجود نیز باید 404 بماند. | هیچ رفتار جعلی یا Fallback موفقی ساخته نشد و این وضعیت‌ها حفظ شدند. |
| Header و Navigation | Treatment هدر Native و هدر داخل صفحه را هم‌زمان داشت؛ چند صفحه Back نداشتند و Transition/Gesture بین Stackها یکدست نبود. | سیاست مشترک Native Stack در همهٔ Stackها اعمال شد: هدر Native مخفی، Transition افقی Native، Gesture لبه‌ای و هدر Canonical داخل صفحه. Bottom Tabs از Fade استفاده می‌کند. Swipe تمام‌صفحه عمداً فعال نشد تا با Swipe ردیف‌های Today رقابت نکند. |

## قرارداد جدید نبودن Patient Profile

پاسخ Backend برای نبودن Self Patient همچنان HTTP 404 است، اما بدنهٔ خطا کد پایدار زیر را دارد:

```json
{
  "code": "PATIENT_PROFILE_REQUIRED",
  "status": 404
}
```

مسیرهایی که این معنا در آن‌ها پوشش داده یا مستند شد:

- `GET, POST /medication/my`
- `GET /reminders/today`
- `GET /reminders/history`
- `GET /reminders/performance`
- `GET /reminders/streak`
- `GET, PATCH /patient/profile/me`
- `GET /patient/profile/me/with-completion`

تفکیک امنیتی حفظ شده است:

- نبود Self Profile در حل ضمنی: `PATIENT_PROFILE_REQUIRED`
- Patient صریح ناموجود یا غیرقابل دسترس: `NOT_FOUND`
- Progress بدون Subject: معنای عمومی قبلی حفظ شده و App از Persons به‌عنوان Discovery استفاده می‌کند تا همان خطا را با Aggregate تکرار نکند.

## اصلاح تقدم Routeها

| مسیر Literal | Route سایه‌انداز قبلی | نتیجهٔ قبلی محتمل | اصلاح و شاهد |
|---|---|---|---|
| `GET /medication/my/plans` | `GET /medication/my/:patientMedicationId` | رد شدن با UUID Pipe یا رسیدن به Handler اشتباه | ثبت `MedicationPlanController` پیش از `PatientMedicationController`؛ تست HTTP هر دو مسیر Literal و UUID را بررسی می‌کند. |
| `GET /routines/today` | `GET /routines/:id` | جست‌وجوی روتین با ID برابر `today` و 404 | ثبت `GetTodayRoutineController` پیش از `GetRoutineController`؛ تست HTTP هر دو مسیر را بررسی می‌کند. |

در 12 جفت دیگر، Handler Literal در همان Controller پیش از Handler پارامتری اعلان شده است. سه هم‌پوشانی ظاهری با `/medication/my/:id/adherence` برای شناسهٔ معتبر عملاً تداخل ندارند، چون Segment چهارم آن مسیر Literal `adherence` است.

## رفتار آفلاین و Idempotency

- صف Legacy و Sync بادوام دارو هر دو Owner-scoped هستند.
- Replay بدون کاربر واردشده یا بدون Access Token انجام نمی‌شود و دادهٔ کاربر دیگری لمس نمی‌شود.
- رأی قطعی سرور با همان Payload تکرار نمی‌شود؛ خطای شبکه، 5xx، 401، 408 و 429 قابل تلاش مجدد می‌مانند.
- ایجاد برنامهٔ دارویی Wizard استثنای «عدم حذف بی‌صدا» را حفظ می‌کند، چون حذف آن یعنی از دست رفتن برنامه‌ای که کاربر تأیید کرده است.
- ترتیب مرحله‌ای Sync دارو، Client ID پایدار، Idempotency Key اختصاصی Endpoint و Guard تعارض 409 قبلی حفظ شده‌اند.
- نبود Profile در Sync دارو دادهٔ محلی را پاک نمی‌کند و پس از ساخت Profile قابل ادامه است.

## شواهد تست و گیت‌ها

### YARA_APP

| گیت/تست | نتیجهٔ واقعی |
|---|---|
| `npx tsc --noEmit` | موفق، بدون خطای TypeScript |
| Jest کامل (`npx jest --runInBand`) | **149 Suite موفق از 149؛ 1308 تست موفق از 1308** |
| `npx expo lint` | ناموفق با همان Baseline قبلی: **271 مشکل (64 خطا، 207 هشدار)**؛ هیچ افزایشی نسبت به Baseline ایجاد نشده است. |
| تست متمرکز Sync محلی دارو | 1 Suite و 13 تست موفق؛ شامل تفکیک `PATIENT_PROFILE_REQUIRED` از Conflict. |
| تست Progress Dashboard | 28 تست موفق؛ برای حذف ناپایداری زمانی، دو اجرای پیاپی نیز موفق بود. |
| تست Progress + Settings Screens | 2 Suite و 43 تست موفق. |
| تست Today Reminders + Medication Management | 2 Suite و 15 تست موفق. |

### YARA_BACKEND

| گیت/تست | نتیجهٔ واقعی |
|---|---|
| `npm run build` | موفق (`nest build`) |
| Jest کامل (`npx jest --runInBand`) | **176 Suite موفق + 2 Suite ردشده؛ 1419 تست موفق + 12 تست ردشده، از مجموع 178 Suite و 1431 تست** |
| `npm run openapi:check` | موفق: 0 خطا، 290 هشدار؛ 292 Code Path در برابر 293 Spec Path؛ 0 مسیر مستندنشده و 0 ناهم‌خوانی Method |
| تست‌های متمرکز Patient Access/Profile، Exception Filter و Reminder Occurrence | 4 Suite و 43 تست موفق |
| تست HTTP تقدم Route دارو و Routine | 2 Suite و 4 تست موفق |
| ESLint بدون `--fix` روی دو فایل تست HTTP جدید | موفق و بدون خطا |
| ESLint پروژه | اسکریپت `npm run lint` اجرا نشد، چون در تعریف پروژه `--fix` دارد و فایل‌ها را تغییر می‌دهد. فایل‌های قدیمی لمس‌شده بدهی lint قبلی دارند؛ برای نمونه مجموعهٔ هدف قبلی در Baseline دارای 61 خطای از پیش موجود بود. |

هشدارهای OpenAPI عمدتاً بدهی قبلی‌اند. پاسخ دامنه‌ای `PatientProfileRequired` طبق Rule سبک `R-LINT-16` غیرCanonical شمرده می‌شود، مشابه پاسخ قبلی `Gone`؛ این هشدار خطای قرارداد نیست و اعتبارسنجی مسیرها موفق است.

## حدود راستی‌آزمایی Runtime

موارد زیر انجام نشده‌اند و نباید از این گزارش نتیجهٔ معکوس گرفت:

- هیچ Staging امن، Credential آزمایشی قابل استفاده یا دیتابیس مجاز برای اجرای End-to-End در دسترس نبود.
- هیچ درخواست Production ارسال نشد.
- تست‌های HTTP تقدم Route با Nest واقعی و Supertest اجرا شدند، اما Serviceها و JWT Guard در آن‌ها Mock بودند و دیتابیس درگیر نبود.
- وجود واقعی Patient، Medication، Plan یا Occurrence در یک دیتابیس خاص بررسی نشده است.
- روی تلفن فیزیکی، Expo Go/Device Build، اعلان، Reboot، Battery Optimization یا Focus/DND آزمونی انجام نشده است.
- مقدار IP فایل `.env` فقط برای شبکهٔ توسعه‌ای است که در آن ثبت شده؛ رسیدن تلفن کاربر به Backend روی شبکهٔ او همچنان باید جداگانه بررسی شود.
- Migrationای برای این مأموریت لازم یا اجرا نشد.

## ریسک‌ها و کارهای باقی‌مانده

1. **Operationهای Legacy بدون Owner:** اگر روی دستگاهی Operation قدیمی بدون `ownerUserId` وجود داشته باشد، برای جلوگیری از Replay میان‌حسابی نمایش یا اجرا نمی‌شود. بازیابی آن نیازمند تصمیم محصول و مسیر امن اثبات مالکیت است؛ حدس‌زدن Owner امن نیست.
2. **ترتیب Routeها شکننده است:** دو سایه‌اندازی واقعی اصلاح و تست شدند، اما جفت‌های Literal/Parameter دیگر به ترتیب اعلان Handler تکیه دارند. پیشنهاد می‌شود در آینده برای همهٔ آن‌ها تست HTTP تقدم Route اضافه شود.
3. **بدهی Lint App:** 271 مشکل Baseline باقی مانده است؛ این مأموریت آن را بدتر نکرد، اما پاک‌سازی آن کار جداگانه‌ای است.
4. **بدهی Lint و هشدار OpenAPI در Backend:** خطاهای سبک/نوع در چند فایل قدیمی و 290 هشدار OpenAPI باقی‌اند؛ Build، Jest و Path Validation موفق‌اند.
5. **نبود شاهد Staging/Device:** پیش از Release باید با Backend و دیتابیس آزمایشی مجاز، سناریوهای ورود بدون Profile، ساخت Profile، Today، Medication Plans، Offline Replay و تعویض حساب روی دستگاه واقعی اجرا شوند.
6. **Swipe-back تمام‌صفحه:** عمداً فعال نشده تا با Gesture ردیف‌های Today تداخل نکند؛ Back لبه‌ای و دکمهٔ Canonical مسیر برگشت فعلی هستند.

## فایل‌های تغییرکرده

### YARA_APP

**فایل‌های ویرایش‌شده (51):**

- `.env`
- `src/app/bootstrap/hydrateAccount.ts`
- `src/app/bootstrap/useAppBootstrap.ts`
- `src/app/offline/offlineQueue.ts`
- `src/app/offline/useOfflineSync.test.tsx`
- `src/app/offline/useOfflineSync.ts`
- `src/app/queryClient.ts`
- `src/app/state/accountStore.ts`
- `src/app/state/pinStore.ts`
- `src/app/state/settingsStore.test.ts`
- `src/app/state/settingsStore.ts`
- `src/features/account/hooks/useCompleteOnboarding.ts`
- `src/features/account/hooks/useProfileProgressSummary.ts`
- `src/features/account/screens/profileHubScreen.test.tsx`
- `src/features/progress/hooks/useProgress.ts`
- `src/features/progress/screens/ProgressCustomizeScreen.tsx`
- `src/features/progress/screens/ProgressExportPdfScreen.tsx`
- `src/features/progress/screens/ProgressOnlineViewScreen.tsx`
- `src/features/progress/screens/ProgressScreen.tsx`
- `src/features/progress/screens/progressDashboardScreen.test.tsx`
- `src/features/reminder/local/localMedicationReminder.types.ts`
- `src/features/reminder/local/localMedicationReminderSync.test.ts`
- `src/features/reminder/local/localMedicationReminderSync.ts`
- `src/features/settings/settingsScreens.test.tsx`
- `src/features/today/hooks/useNotificationWindowSync.test.tsx`
- `src/features/today/hooks/useReminders.test.tsx`
- `src/features/today/hooks/useReminders.ts`
- `src/features/today/screens/TodayScreen.test.tsx`
- `src/features/today/screens/TodayScreen.tsx`
- `src/features/treatment/hooks/useActivities.ts`
- `src/features/treatment/hooks/useMeasurements.ts`
- `src/features/treatment/hooks/useMedications.ts`
- `src/features/treatment/hooks/useSymptoms.ts`
- `src/features/treatment/screens/MedicationDetailScreen.tsx`
- `src/features/treatment/screens/TreatmentScreen.tsx`
- `src/features/treatment/screens/medicationManagement/medicationManagementScreens.test.tsx`
- `src/features/treatment/screens/medicationManagement/medicationManagementShared.tsx`
- `src/features/treatment/utils/planSubmitErrors.ts`
- `src/lib/api/client.test.ts`
- `src/lib/api/client.ts`
- `src/lib/api/errors.ts`
- `src/navigation/navigators/AccountStackNavigator.tsx`
- `src/navigation/navigators/AuthNavigator.tsx`
- `src/navigation/navigators/BottomTabsNavigator.tsx`
- `src/navigation/navigators/CareNetworkStackNavigator.tsx`
- `src/navigation/navigators/ContentStackNavigator.tsx`
- `src/navigation/navigators/ProgressStackNavigator.tsx`
- `src/navigation/navigators/RootNavigator.tsx`
- `src/navigation/navigators/SupportStackNavigator.tsx`
- `src/navigation/navigators/TodayStackNavigator.tsx`
- `src/navigation/navigators/TreatmentStackNavigator.tsx`

**فایل‌های جدید (9):**

- `docs/audit/API_404_CONTRACT_MATRIX_FA.md`
- `docs/audit/API_404_MISMATCH_EVIDENCE_REPORT_FA.md`
- `src/app/queryClient.test.ts`
- `src/app/state/accountStore.test.ts`
- `src/app/state/pinStore.test.ts`
- `src/features/treatment/hooks/useMeasurements.test.tsx`
- `src/features/treatment/hooks/useMedications.test.tsx`
- `src/navigation/screenOptions.test.ts`
- `src/navigation/screenOptions.ts`

### YARA_BACKEND

**فایل‌های ویرایش‌شده (10):**

- `openapi/openapi-v1.yaml`
- `src/common/filters/all-exceptions.filter.spec.ts`
- `src/common/filters/all-exceptions.filter.ts`
- `src/modules/medication/medication.module.ts`
- `src/modules/reminder-core/services/reminderOccurrence.service.spec.ts`
- `src/modules/routine/routine.module.ts`
- `src/modules/userProfile/services/patientAccess.service.spec.ts`
- `src/modules/userProfile/services/patientAccess.service.ts`
- `src/modules/userProfile/services/patientProfile.service.spec.ts`
- `src/modules/userProfile/services/patientProfile.service.ts`

**فایل‌های جدید (4):**

- `docs/audit/API_404_CONTRACT_MATRIX_FA.md`
- `docs/audit/API_404_MISMATCH_EVIDENCE_REPORT_FA.md`
- `src/modules/medication/controllers/medication-route-precedence-http.foundation.spec.ts`
- `src/modules/routine/controllers/routine-route-precedence-http.foundation.spec.ts`

## جمع‌بندی

در سطح کد، Call Siteهای App به Handlerهای ثبت‌شده و مستند Backend متصل‌اند؛ 404های ناشی از نبودن Profile اکنون معنا و کد مشخص دارند و به‌صورت تکراری شلیک نمی‌شوند؛ Replay آفلاین مالک‌محور و محدود است؛ دو Route واقعیِ زیر سایه اصلاح شده‌اند؛ و Header/Navigation در Treatment و Stackهای اصلی یکدست شده است.

**وضعیت نهایی: Verified at code level — بدون Commit و بدون Push.**
