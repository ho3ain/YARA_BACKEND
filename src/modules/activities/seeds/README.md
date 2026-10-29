# Seed کاتالوگ فعالیت‌ها

این Seed کاتالوگ سیستمی فعالیت‌ها را در جدول canonical یعنی `activity.activity_templates` ثبت می‌کند؛ همان جدولی که Endpoint کاتالوگ Backend (`GET /activities/catalog`) می‌خواند و App هنگام ساخت یادآور فعالیت از آن استفاده می‌کند.

## اجرای Seed

ابتدا Migrationها را اجرا کنید. مقدار جدید `quantity` برای `metric_type` با Migration شناسهٔ `1798600000000` به enum دیتابیس اضافه می‌شود؛ Seed پیش از آن متوقف خواهد شد و ۴ فعالیت کمّی را در enum قدیمی ثبت نخواهد کرد.

```bash
npm run migration:run
```

پیش‌نمایش بدون تغییر در دیتابیس:

```bash
npm run seed:activity-catalog -- --dry-run
```

اجرای واقعی:

```bash
npm run seed:activity-catalog
```

اجرای فایل بررسی‌شدهٔ دیگری با همان قرارداد:

```bash
npm run seed:activity-catalog -- --file ./activity-catalog.json
```

اتصال دیتابیس از متغیرهای محیطی موجود Backend (`DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`) خوانده می‌شود.

بازگردانی Migration مقدار `quantity` تا زمانی که فعالیتی با این متریک در جدول وجود دارد، عمداً متوقف می‌شود؛ ابتدا باید آن ردیف‌ها آگاهانه remap یا حذف شوند تا داده‌ای بی‌صدا از بین نرود.

## قرارداد فایل منبع

ریشهٔ فایل فقط یک فیلد دارد و هر فعالیت دقیقاً همین پنج فیلد را ارائه می‌کند:

```json
{
  "activities": [
    {
      "key": "water_intake",
      "name": "نوشیدن آب",
      "category": "تغذیه و نوشیدنی",
      "metric_type": "quantity",
      "default_unit": "میلی‌لیتر"
    }
  ]
}
```

| فایل منبع | ستون Backend | قانون |
|---|---|---|
| `key` | `key` | یکتا، lower snake_case، حداکثر ۱۰۰ کاراکتر |
| `name` | `name` | نام نمایشی، حداکثر ۱۵۰ کاراکتر |
| `category` | `category` | دستهٔ نمایشی، حداکثر ۱۰۰ کاراکتر |
| `metric_type` | `metric_type` | یکی از مقدارهای `ActivityMetricType` |
| `default_unit` | `default_unit` | حداکثر ۵۰ کاراکتر؛ برای `completion` الزاماً `null` و برای بقیهٔ متریک‌ها غیرخالی |

شناسه (`id`) در فایل منبع داده نمی‌شود. برای هر `key` یک UUIDv5 قطعی با فضای نام `YARA.local/activity-catalog/v1/` ساخته می‌شود و `is_system` برای ردیف‌های Seed برابر `true` است.

## دادهٔ فعلی

- فعالیت‌ها: ۱۸۲
- دسته‌ها: ۱۱
- `duration`: ۱۰۳ فعالیت
- `completion`: ۷۵ فعالیت
- `quantity`: ۴ فعالیت (`water_intake`، `caffeine_intake`، `calorie_tracking` و `alcohol_tracking`)

سه فعالیت `cpap_use`، `bipap_use` و `oxygen_therapy` مدت را با واحد `ساعت` ثبت می‌کنند. مقدار خام کاربر و واحد آن در رویداد Progress حفظ می‌شود؛ فقط نمودار روزانهٔ «دقیقه» هنگام تجمیع، ساعت را به دقیقه تبدیل می‌کند تا مثلاً ۸ ساعت به‌صورت ۴۸۰ دقیقه دیده شود، نه ۸ دقیقه.

## رفتار idempotent و ایمنی

- رکورد گمشده درج می‌شود.
- رکوردی که UUID قطعی Seed را دارد، در صورت تغییر فیلدهای نمایشی در فایل مرجع به‌روز می‌شود.
- اگر رکوردی دستی با UUID دیگر قبلاً همان `key` را گرفته باشد، Seed آن را جایگزین یا حذف نمی‌کند و در نتیجه `skippedExistingKey` گزارش می‌دهد.
- اگر UUID قطعی Seed برای `key` دیگری ثبت شده باشد، Seed وضعیت را conflict می‌داند و CLI کل تراکنش را rollback می‌کند.
- هیچ رکوردی حذف نمی‌شود؛ حذف فعالیتی از فایل مرجع، آن را از دیتابیس پاک نمی‌کند.
- اجرای هم‌زمان CLIها با advisory lock تراکنشی PostgreSQL سریال می‌شود.
- Parser فیلد ناشناخته، `key` تکراری، متریک ناشناخته، واحد ناسازگار یا مقدار طولانی‌تر از ستون Backend را رد می‌کند و هیچ مقدار ناقصی را silently کوتاه یا حذف نمی‌کند.

## قرارداد مصرف

```http
GET /activities/catalog
GET /activities/catalog?q=پیاده‌روی
```

Backend رکوردها را بر اساس `name` مرتب می‌کند و در حالت جست‌وجو روی نام فیلتر انجام می‌دهد. App همین پاسخ را برای انتخاب فعالیت نشان می‌دهد؛ `quantity` مانند دیگر متریک‌های غیراز `completion` یک ورودی عددی با واحد همان فعالیت دریافت می‌کند.
