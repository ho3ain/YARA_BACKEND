# Seed کاتالوگ اندازه‌گیری‌ها

این Seed واحدهای اندازه‌گیری را در `measurement.units` و تعریف‌های اندازه‌گیری را در `measurement.definitions` ثبت می‌کند؛ همان دو جدولی که Backend برای کاتالوگ، ساخت Plan، ثبت Record و تبدیل واحد استفاده می‌کند.

## اجرای Seed

ابتدا Migrationها را اجرا کنید. برای خود کاتالوگ اندازه‌گیری Migration تازه‌ای لازم نیست، چون ستون‌ها و enumهای فعلی Backend همهٔ داده‌های این فایل را پشتیبانی می‌کنند؛ اما جدول‌ها باید از قبل ساخته شده باشند.

```bash
npm run migration:run
```

پیش‌نمایش بدون تغییر در دیتابیس:

```bash
npm run seed:measurement-catalog -- --dry-run
```

اجرای واقعی:

```bash
npm run seed:measurement-catalog
```

اجرای فایل بررسی‌شدهٔ دیگری با همان قرارداد:

```bash
npm run seed:measurement-catalog -- --file ./measurement-catalog.json
```

اتصال دیتابیس از متغیرهای محیطی Backend (`DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`) خوانده می‌شود.

## قرارداد فایل منبع

ریشهٔ فایل دقیقاً دو آرایه دارد: `measurement_units` و `measurements`.

هر واحد این فیلدها را دارد:

```json
{
  "code": "lb",
  "name": "پوند",
  "symbol": "lb",
  "conversion_meta": {
    "base_unit_code": "kg",
    "multiply_factor": 0.45359237,
    "add_offset": 0
  }
}
```

هر تعریف اندازه‌گیری دست‌کم `slug`، `display_name`، `category`، `value_type`، `default_unit_code` و `allowed_unit_codes` را دارد. فیلدهای `description` و `search_keywords` می‌توانند `null` باشند و اگر فیلدهای boolean حذف شوند، پیش‌فرض Entity اعمال می‌شود: `supports_goal=false`، `supports_reminder=true`، `supports_notes=true`، `is_popular=false` و `is_active=true`.

| فایل منبع | ستون Backend | قانون اصلی |
|---|---|---|
| واحد `code` | `measurement.units.code` | یکتا و case-sensitive، حداکثر ۲۰ کاراکتر |
| واحد `name` / `symbol` | `name` / `symbol` | حداکثر ۱۲۰ / ۲۰ کاراکتر |
| `conversion_meta` | `conversion_meta` | `base = raw × multiply_factor + add_offset` |
| تعریف `slug` | `measurement.definitions.slug` | یکتا، lower-case و حداکثر ۱۲۰ کاراکتر |
| `default_unit_code` | `default_unit_code` | باید داخل `allowed_unit_codes` باشد |
| `allowed_unit_codes` | `allowed_unit_codes` | همه باید در `measurement_units` وجود داشته و با واحد پیش‌فرض قابل تبدیل باشند |

شناسه‌ها در فایل منبع داده نمی‌شوند. برای واحد از `code` و برای تعریف از `slug` یک UUIDv5 قطعی ساخته می‌شود؛ فضای نام دو جدول جدا است تا شناسهٔ یک واحد و یک تعریف با هم قاطی نشوند.

## قاعدهٔ تبدیل واحد

سرویس فعلی Backend دقیقاً یک گام تبدیل انجام می‌دهد:

```text
مقدار واردشده ← base مشترک ← واحد پیش‌فرض تعریف
```

پس Seed این موارد را رد می‌کند:

- `base_unit_code` ناموجود؛
- ضریب صفر، منفی یا غیرمتناهی؛
- واحد self-base با تبدیل غیر identity؛
- زنجیرهٔ چندمرحله‌ای مثل `mg → g → kg`؛ برای چنین واحدی باید ضریب مستقیم آن نسبت به base نهایی در فایل داده شود؛
- واحد مجازِ ناسازگار با base واحد پیش‌فرض.

## دادهٔ فعلی

- واحدها: ۲۹
- گروه‌های base تبدیل: ۱۹
- تعریف‌ها: ۴۵
- `single`: ۴۴ تعریف
- `compound`: یک تعریف (`blood_pressure` با دو جزء `systolic` و `diastolic`)
- محبوب: ۱۳ تعریف
- پشتیبان هدف: ۱۶ تعریف
- پشتیبان یادآور: ۲۱ تعریف

در قرارداد فعلی App، تنها مقدار compound قابل ثبت فشار خون است؛ بنابراین Parser تعریف compound دیگری را قبول نمی‌کند تا کاتالوگی ساخته نشود که Backend ذخیره کند اما App نتواند اجزای آن را درست ثبت کند.

## رفتار idempotent و ایمنی

- واحد یا تعریف گمشده درج می‌شود؛ ابتدا واحدها و بعد تعریف‌ها اعمال می‌شوند.
- رکوردی که UUID قطعی Seed را دارد، در صورت تغییر فایل مرجع به‌روز می‌شود.
- اگر رکورد دستی با UUID دیگری همان `code` یا `slug` را گرفته باشد، Seed آن را جایگزین نمی‌کند و `skippedExistingNaturalKey` گزارش می‌دهد.
- اگر UUID قطعی Seed روی `code` یا `slug` دیگری باشد، هر دو جدول قبل از نوشتن preflight می‌شوند، conflict گزارش می‌شود و CLI کل تراکنش را rollback می‌کند.
- هیچ رکوردی حذف نمی‌شود.
- اجرای هم‌زمان CLIها با advisory lock تراکنشی PostgreSQL سریال می‌شود.
- Parser فیلد ناشناخته، کلید تکراری، ارجاع واحد ناموجود، enum نامعتبر یا گراف تبدیل ناسازگار با مبدل Backend را رد می‌کند.

## قرارداد مصرف

```http
GET /measurement/catalog
GET /measurement/catalog/popular
GET /measurement/catalog/search?q=ترازو
```

جست‌وجو روی `display_name`، `slug` و `search_keywords` انجام می‌شود و فقط تعریف‌های فعال را برمی‌گرداند.

صفحهٔ انتخاب اندازه‌گیری در App بخشی از فلوی ساخت یادآور است و همیشه Plan را با `reminder_enabled: true` می‌سازد؛ بنابراین فقط تعریف‌های `supports_reminder: true` در آن فهرست نشان داده می‌شوند. تعریف‌های دیگر همچنان در کاتالوگ Backend و API وجود دارند، اما وارد فلویی نمی‌شوند که در قدم آخر به‌علت پشتیبانی‌نکردن از یادآور رد شود.
