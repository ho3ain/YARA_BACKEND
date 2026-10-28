# گزارش نهایی Seed کاتالوگ دارو

## خلاصهٔ نتیجه

فایل کاتالوگ داروی ارائه‌شده به‌صورت یک Seed نسخه‌دار، تکرارپذیر و هماهنگ با مدل canonical Backend پیاده‌سازی شد. Seed در جدول `medication.medications` می‌نشیند؛ همان مدلی که در جست‌وجوی کاتالوگ دارو در App و Panel و هنگام ثبت یادآور برای داروی جدید استفاده می‌شود.

در بررسی اتصال App مشخص شد که مسیر جست‌وجوی دارو یک ناهماهنگی واقعی در شکل پاسخ داشت: Backend پاسخ `{ items, total, limit, offset }` برمی‌گرداند، اما App آن را `{ data, total }` می‌خواند و در نتیجه نتیجهٔ موفق Backend در صفحهٔ انتخاب دارو خالی دیده می‌شد. این قرارداد در App اصلاح و برای آن تست regression اضافه شد.

همچنین برای اینکه داروهای هم‌نام در نتایج جست‌وجو قابل تفکیک باشند، App اکنون `strength` و `dosage_form` را در کنار نام ژنریک نمایش می‌دهد.

## دادهٔ منبع

فایل منبع بدون تغییر محتوایی در مسیر زیر قرار گرفت:

```text
src/modules/medication/seeds/data/medication-catalog.json
```

SHA-256 فایل:

```text
f6e3b0b178ee21585d907546097a72cec0d9a35abf69a849407ff268e23289d7
```

مشخصات داده:

| شاخص | مقدار |
|---|---:|
| رکوردهای فایل منبع | ۳٬۶۵۰ |
| رکوردهای canonical قابل درج | ۳٬۱۲۶ |
| رکوردهای تکراری ادغام‌شده | ۵۲۴ |
| گروه‌های تکراری | ۳۵۵ |
| نام ژنریک یکتا در منبع | ۱٬۵۲۰ |
| نام فارسی یکتا در منبع | ۱٬۵۱۸ |
| مقدارهای یکتای strength در منبع | ۹۶۳ |
| شکل دارویی یکتا | ۸۱ |
| بیشترین طول نام فارسی | ۸۸ |
| بیشترین طول نام ژنریک | ۱۰۰ |
| بیشترین طول شکل دارویی | ۶۴ |
| بیشترین طول strength | ۲۲۰ |

## تصمیم مدل و نگاشت

جدول `medication.medication_catalog` و Entity متناظر آن legacy/deprecated هستند و مسیر نوشتن آن‌ها فعال نیست؛ بنابراین Seed روی مدل canonical زیر انجام می‌شود:

```text
src/entities/medication/medication.entity.ts
medication.medications
```

نگاشت فیلدها:

| فایل منبع | ستون Backend |
|---|---|
| `name` | `name` |
| `generic_name` | `generic_name` |
| `form` | `dosage_form` |
| `strength` | `strength` |
| `medication_id` عددی | در DB ذخیره نمی‌شود |

مدل canonical ستون external/source id ندارد و برای این کار ستون جدیدی اختراع نشد. شناسه‌های عددی در فایل منبع نسخه‌دار داخل Repo حفظ شده‌اند و لایهٔ تبدیل، آن‌ها را برای گزارش ادغام duplicateها نگه می‌دارد، اما به DB نمی‌نویسد.

## قانون duplicate و شناسهٔ قطعی

سرویس فعلی کاتالوگ هنگام create/update، duplicate را بر اساس ترکیب زیر کنترل می‌کند:

```text
LOWER(name)
LOWER(brand_name)
LOWER(dosage_form)
LOWER(strength)
```

Seed دقیقاً همین قانون را اعمال می‌کند. به همین دلیل ۵۲۴ رکوردی که فقط شناسهٔ عددی منبعشان متفاوت بود، به رکورد تکراری در جست‌وجو تبدیل نمی‌شوند.

برای هر رکورد canonical یک UUIDv5 قطعی از همان کلید ساخته می‌شود. نتیجه:

- اجرای دوبارهٔ Seed رکورد جدید نمی‌سازد.
- شناسه‌ها بین محیط‌های مختلف ثابت‌اند.
- تغییر reviewed در فایل منبع می‌تواند همان رکورد Seedشده را به‌روز کند.
- شناسهٔ عددی منبع با UUID اصلی Backend مخلوط نمی‌شود.

در یک گروه، دو املای ژنریک `CICLOSPORIN` و `CYCLOSPORIN` برای یک نام فارسی، شکل و قدرت یکسان وجود داشت. طبق قانون Backend این دو یک رکورد canonical هستند. نمایندهٔ قطعی گروه، رکورد دارای کمترین شناسهٔ عددی منبع است (`6815`)، بنابراین مقدار ذخیره‌شده `CICLOSPORIN` است و هر دو شناسهٔ منبع در نتیجهٔ تبدیل ثبت می‌شوند.

## اصلاح ظرفیت strength

ستون canonical `strength` قبلاً `varchar(100)` بود. در فایل منبع ۳۴ رکورد strength طولانی‌تر از ۱۰۰ کاراکتر داشتند که پس از canonicalization شامل ۱۶ رکورد یکتای طولانی‌تر از ۱۰۰ کاراکتر است؛ بیشترین طول ۲۲۰ کاراکتر است.

برای جلوگیری از truncate شدن هویت داروهای ترکیبی:

- Entity canonical به `varchar(255)` تغییر کرد.
- سقف DTO ساخت/ویرایش دارو به ۲۵۵ تغییر کرد.
- OpenAPI به‌روز شد.
- Migration زیر اضافه شد:

```text
src/migrations/1798400000000-ExpandMedicationStrength.ts
```

Migration فقط جدول canonical را تغییر می‌دهد. Down آن در صورت وجود مقدارهای طولانی‌تر از ۱۰۰ کاراکتر عمداً توسط PostgreSQL رد می‌شود تا دادهٔ دارویی بی‌صدا بریده نشود.

Seed نیز پیش از نوشتن، ظرفیت واقعی ستون در DB هدف را بررسی می‌کند و اگر Migration اجرا نشده باشد با پیام روشن متوقف می‌شود.

## نحوهٔ اجرا در هر محیط

در Repo بک‌اند، ابتدا Migration و سپس Seed اجرا شود:

```bash
npm ci
npm run migration:run
npm run seed:medication-catalog -- --dry-run
npm run seed:medication-catalog
```

`--dry-run` فقط اعتبارسنجی و محاسبهٔ نتیجه را انجام می‌دهد و چیزی در DB نمی‌نویسد.

اتصال DB از متغیرهای موجود Backend خوانده می‌شود:

```text
DB_HOST
DB_PORT
DB_USERNAME
DB_PASSWORD
DB_NAME
```

## رفتار ایمنی Seed

Seed این رفتار را دارد:

1. رکورد canonical گمشده را درج می‌کند.
2. رکوردی را که UUID قطعی Seed دارد، اگر فایل reviewed تغییر کرده باشد به‌روز می‌کند.
3. اگر داروساز قبلاً همان کلید canonical را با UUID دیگری ساخته باشد، رکورد دستی را حذف یا جایگزین نمی‌کند و آن را با عنوان `skippedExistingCanonical` گزارش می‌کند.
4. هیچ رکوردی را حذف نمی‌کند.
5. اگر برای یک کلید هم رکورد Seed و هم رکورد دیگری وجود داشته باشد، وضعیت را مبهم تلقی می‌کند؛ تراکنش commit نمی‌شود تا duplicate موجود دستی بررسی شود.
6. کل عملیات در یک تراکنش و با advisory lock انجام می‌شود تا دو اجرای هم‌زمان Seed با هم رقابت نکنند.
7. دادهٔ malformed، فیلد اضافی، فیلد خالی، شناسهٔ عددی تکراری یا مقدار بیش‌ازحد طول مجاز باعث توقف می‌شود؛ هیچ مقداری truncate یا بی‌صدا نادیده گرفته نمی‌شود.

## هماهنگی جست‌وجوی دارو

Endpoint موجود حفظ شده است:

```http
GET /medication/catalog?q=...&limit=20&offset=0
```

پاسخ:

```json
{
  "items": [],
  "total": 0,
  "limit": 20,
  "offset": 0
}
```

بهبودهای Backend:

- جست‌وجو روی `name`، `generic_name`، `brand_name`، `manufacturer`، `strength` و `dosage_form` انجام می‌شود.
- هر token از عبارت جست‌وجو باید در هویت ترکیبی دارو پیدا شود؛ برای نمونه نام دارو + قدرت قابل جست‌وجو است.
- گونه‌های عربی/فارسی مانند `ي/ی` و `ك/ک` یکسان‌سازی می‌شوند.
- نیم‌فاصله (ZWNJ)، فاصلهٔ معمولی و NBSP معادل در نظر گرفته می‌شوند.
- ارقام فارسی و عربی به ارقام ASCII تبدیل می‌شوند.
- اعراب و tatweel در جست‌وجو نادیده گرفته می‌شوند.
- کاراکترهای wildcard در ورودی کاربر escape می‌شوند.
- فیلتر `dosageForm` نسبت به حروف کوچک/بزرگ حساس نیست.
- تطابق دقیق و ابتدای نام فارسی/ژنریک بالاتر از تطابق ضعیف‌تر قرار می‌گیرد.
- ترتیب نتایج پس از رتبهٔ جست‌وجو قطعی است: نام، نام ژنریک، قدرت، شکل دارویی و شناسه.

بهبودهای App:

- نوع پاسخ کاتالوگ به `CatalogMedicationPage` اصلاح شد.
- صفحهٔ انتخاب دارو اکنون `data.items` را می‌خواند.
- زیرعنوان هر نتیجه قدرت، شکل دارویی، نام ژنریک و در صورت وجود نام تجاری را نشان می‌دهد تا رکوردهای هم‌نام اشتباه انتخاب نشوند.
- مسیر ساخت داروی custom در صورت نبود نتیجه یا خطای شبکه بدون تغییر باقی مانده است.

Panel از قبل پاسخ را به‌درستی از `items` می‌خواند و قدرت/شکل دارویی را در label نشان می‌دهد؛ بنابراین برای این مأموریت تغییر کدی در Panel لازم نبود.

## فایل‌های Backend

- `src/modules/medication/seeds/data/medication-catalog.json`
- `src/modules/medication/seeds/medication-catalog-seed.ts`
- `src/modules/medication/seeds/medication-catalog-seed.spec.ts`
- `src/modules/medication/seeds/README.md`
- `scripts/seed-medication-catalog.ts`
- `src/migrations/1798400000000-ExpandMedicationStrength.ts`
- `src/entities/medication/medication.entity.ts`
- `src/modules/medication/dto/create-medication.dto.ts`
- `src/modules/medication/dto/list-medications-query.dto.ts`
- `src/modules/medication/services/medicationCatalog.service.ts`
- `src/modules/medication/services/medicationCatalog.service.spec.ts`
- `src/modules/medication/services/medicationCatalogSearch.ts`
- `src/modules/medication/services/medicationCatalogSearch.spec.ts`
- `openapi/openapi-v1.yaml`
- `package.json`

## فایل‌های App

- `src/lib/api/endpoints/medication.ts`
- `src/lib/api/endpoints/medication.contract.test.ts`
- `src/features/treatment/screens/SelectMedicationScreen.tsx`
- `src/features/treatment/components/MedicationSearchItem.tsx`

## شواهد راستی‌آزمایی

### PostgreSQL واقعی disposable

یک PostgreSQL 17.11 موقت و جدا از هر DB کاربر ساخته شد. کل زنجیرهٔ Migration از DB خالی با موفقیت اجرا شد و Migration جدید در انتهای زنجیره اعمال شد:

```text
ExpandMedicationStrength1798400000000 has been executed successfully
strength = varchar(255)
initial medications = 0
```

نتایج Seed:

| اجرا | نتیجه |
|---|---|
| Dry-run اول | ۳٬۱۲۶ درج پیش‌بینی شد و شمارش DB همچنان ۰ ماند |
| اجرای واقعی اول | `inserted=3126` |
| اجرای واقعی دوم | `unchanged=3126`, `inserted=0`, `updated=0` |
| تغییر موقت UUID یک رکورد به UUID دستی | `skippedExistingCanonical=1` و هیچ duplicate ساخته نشد |
| تغییر موقت generic یک رکورد Seedشده | Dry-run مقدار `updated=1` را گزارش کرد و اجرای واقعی آن را به مقدار منبع برگرداند |

کنترل نهایی DB:

```text
total = 3126
unique medication_id = 3126
canonical duplicate groups = 0
empty name/generic/form/strength = 0
max strength length = 220
canonical strengths over 100 chars = 16
```

### اجرای واقعی سرویس جست‌وجو روی همان DB

`MedicationCatalogService.listMedications` به‌صورت واقعی روی DB seeded اجرا شد:

| جست‌وجو | نتیجه |
|---|---|
| `مترونیدازول` | ۶ نتیجه، با قدرت و شکل‌های متفاوت |
| `سيكلوسپورين ۰.۰۵` با صفحه‌کلید عربی و ارقام فارسی | ۱ نتیجهٔ درست |
| `متیل پردنیزولون استات` با فاصله به‌جای نیم‌فاصله | ۱ نتیجهٔ درست |
| `METFORMIN ۵۰۰` | ابتدا متفورمین هیدروکلراید ۵۰۰، سپس نتایج مرتبط |
| `q=مترونیدازول`, `dosageForm=gel` | ۱ نتیجهٔ درست |
| `q=_` | ۰ نتیجه؛ wildcard به‌صورت literal escape شد |

### گیت‌های Backend

```text
Focused Jest: 3 suites passed, 28 tests passed
Full Jest: 178 suites passed, 2 skipped; 1437 tests passed, 12 skipped
Build: npm run build passed
OpenAPI: 0 errors, 290 pre-existing warnings, 0 undocumented paths, 0 method mismatches
Focused ESLint on changed production files: passed
```

### گیت‌های App

```text
Focused Jest: medication catalog contract + useMedications passed
TypeScript: npx tsc --noEmit passed
Full Jest rerun: 150 suites passed; 1310 tests passed
Expo lint: 271 problems (64 errors, 207 warnings) — exactly the pre-existing baseline
```

در اجرای کامل اول App یک تست نامرتبط Progress به‌صورت timing-flaky شکست خورد. همان Suite به‌تنهایی ۲۸/۲۸ پاس شد و اجرای کامل دوم ۱۵۰/۱۵۰ Suite و ۱۳۱۰/۱۳۱۰ تست را پاس کرد.

## محدودیت‌ها و مرز ادعا

- در این محیط به DB واقعی Local/Staging/Production کاربر دسترسی مجاز وجود نداشت؛ Seed روی آن‌ها اجرا نشده است. برای پر شدن DB هر محیط باید دستورهای بخش «نحوهٔ اجرا» در همان محیط اجرا شوند.
- اثبات DB در PostgreSQL disposable انجام شد و پس از تست حذف شد؛ هیچ DB کاربر تغییر نکرد.
- محتوای پزشکی فایل همان‌طور که ارائه شده وارد می‌شود. هیچ ترجمهٔ جدید، تبدیل واحد، دوز، دستور مصرف یا اصلاح پزشکی اختراع نشده است.
- شکل‌های دارویی در منبع انگلیسی‌اند و بدون ترجمه ذخیره می‌شوند؛ این رفتار موجود کاتالوگ و Panel است.
- چون مدل canonical ستون شناسهٔ منبع ندارد، شناسهٔ عددی هر رکورد در DB ذخیره نمی‌شود. اگر ردیابی دائمی source-id داخل DB در آینده نیاز محصول باشد، باید به‌صورت تصمیم Schema جدا تصویب شود؛ فایل منبع نسخه‌دار فعلاً مرجع آن شناسه‌هاست.
- جست‌وجوی App همچنان صفحهٔ اول ۲۰تایی Backend را می‌گیرد. برای دادهٔ فعلی، بیشترین تعداد گونهٔ canonical برای یک نام دقیق ۲۰ است و token قدرت/شکل برای محدود کردن نتایج در دسترس است. افزودن infinite pagination به App تغییر جداگانه‌ای است و برای correctness این Seed لازم نبود.
- تست روی تلفن فیزیکی انجام نشده است؛ شواهد App در سطح TypeScript، Jest و قرارداد API هستند.

## نتیجهٔ نهایی

کاتالوگ دارو به‌صورت Seed canonical آماده است، با دادهٔ واقعی روی PostgreSQL disposable راستی‌آزمایی شده و جست‌وجوی مورد استفاده در ثبت یادآور داروی جدید در Backend و App با قرارداد واقعی هماهنگ شده است. وضعیت این مأموریت در سطح کد و DB disposable: **Verified**.
