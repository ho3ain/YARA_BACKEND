# گزارش آزمون امنیتی و راستی‌آزمایی Care Circle

**تاریخ:** ۲۰۲۶-۱۱-۰۲
**وضعیت: `BACKEND FOUNDATION INCOMPLETE`**

## محیط و حدود

PostgreSQL 17 محلی `127.0.0.1:55439`، کاربر آزمایشی `yara_test` و Redis محلی `127.0.0.1:56379` استفاده شد. فقط DBهای اختصاصی آزمایشی `yara_care_test`, `yara_care_test_legacy`, `yara_care_test_baseline` و cloneهای موقت آنها لمس شدند. هیچ داده واقعی یا deployment استفاده نشد. PostgreSQL و Redis آزمایشی پس از آزمون متوقف شدند؛ برای بازتولید باید نمونه‌های disposable دوباره بالا آورده شوند. E2E مراقبت، `AppModule` واقعی، HTTP، JWT، guard، middleware، service و PostgreSQL را اجرا می‌کند؛ provider خارجی واقعی ندارد.

## نتایج مستقل

| دستور/مجموعه | نتیجه | یادداشت |
|---|---|---|
| `npm run build` | موفق | پس از آخرین تغییر runtime اجرا شد. |
| `npx tsc --noEmit --pretty false` | ناموفق، ۳۶ خطا | baseline ۱۰۸ خطا؛ هر امضای خطای باقی‌مانده در baseline هم وجود داشت. build جای typecheck کل پروژه نیست. |
| `npm test -- --runInBand` | ۱۹۹ suite، ۱۶۲۰ تست موفق؛ ۵ suite و ۱۶ تست skipped | ۰ failure؛ skippedها اجرا/اثبات نشده‌اند. |
| `test/care-circle-revocation-sync.e2e-spec.ts` | **۳۲/۳۲ موفق** | با DB و JWT واقعی آزمایشی؛ همه endpointها تحت پوشش نیستند. |
| `test/care-circle-legacy-migration.e2e-spec.ts` | **۳/۳ موفق** | DB خالی اختصاصی، guard محلی و تست مخرب migration. |
| `test/migration-baseline.e2e-spec.ts` | **۵/۵ موفق** | DB خالی جدا؛ ۶۲ migration، idempotency و boot واقعی. |
| `test/operations-integration.e2e-spec.ts` | **۲۴/۲۴ موفق** | PostgreSQL/Redis آزمایشی؛ نتیجه پس از اصلاح باگ SQL و fixture معتبر. |
| `npx eslint "{src,apps,libs,test}/**/*.ts"` | ناموفق، ۷۳۱۳ error و ۴۱۴ warning | بدون `--fix`. baseline ۶۷۴۱ error و ۳۲۶ warning؛ افزایش باقی‌مانده ثبت می‌شود. |

E2E گسترده، با کنار گذاشتن دو suite نیازمند DB جدا، در اجرای مشترک به پایان نرسید: پردازه `Killed` شد و جمع کل نهایی ندارد. قبل از توقف ۱۱ suite موفق و ۴ suite شکست داشتند؛ داده مشترک روی بعضی شمارش‌ها اثر گذاشت. سپس همه ۱۹ suite به‌صورت اجرای جداگانه آزموده شدند: ۱۵ suite مربوط به حوزه‌های دیگر هر کدام در clone تازه DB baseline، و Care Circle، operations، legacy migration و baseline هرکدام جدا در DB آزمایشی مناسب. جمع دستی این اجراهای مستقل **۱۵ suite موفق و ۴ ناموفق، ۲۲۳ تست موفق و ۸ ناموفق از ۲۳۱** است؛ این خروجی یک اجرای یکپارچه Jest نیست و زمان اجرای چهار failure قبل از آخرین اصلاح read گزارش Care Circle بود. چهار failure مستقل در clone تازه:

| suite مستقل | موفق/کل | failure مشاهده‌شده |
|---|---:|---|
| content platform | ۵۶/۵۷ | تست audit انتظار `must_change_password` از داده‌ای خارج از fixture خودش دارد. |
| doctor messaging | ۹/۱۰ | برای doctor معلق به‌جای ۴۰۴ مورد انتظار، ۴۰۱ بازگشت. |
| pharmacy dashboard | ۲/۷ | قرارداد projection/`days` با assertionهای suite مطابقت ندارد. |
| pharmacist refills | ۷/۸ | فیلد `pharmacy_id` در ردیف queue با انتظار suite مطابقت ندارد. |

۱۱ suite دیگری که با clone تازه مستقل موفق شدند: account lifecycle `۱۲/۱۲`، admin analytics `۱۰/۱۰`، app bootstrap `۳/۳`، content article audit `۳/۳`، content throttle `۳/۳`، doctor patients `۹/۹`، doctor profile `۶/۶`، notification delivery truth `۶/۶`، operations security `۱۲/۱۲`، pharmacist profile `۶/۶` و support journey `۱۵/۱۵`.

این failureها پیروزی محسوب نمی‌شوند؛ لازم است مستقل از Care Circle بررسی شوند و در پایان یک اجرای یکپارچه پایدار نیز انجام شود. هیچ تستی برای سبزکردن pipeline حذف یا ضعیف نشده است.

## پوشش واقعی ۳۲ سناریوی Care Circle

- JWT غایب، نامعتبر و منقضی؛ self و caregiver دارای رضایت؛ ثالث، بیمار دیگر و تغییر query/identifier.
- `VIEW_REPORTS` در برابر `VIEW_ADHERENCE`؛ snapshot قدیمی و permission تازه؛ grant/withdraw فقط توسط subject، policy version، دو caregiver و لغو مستقل.
- revoked/expired با legacy فعال، پاسخ `RELATIONSHIP_REVOKED`/`RELATIONSHIP_EXPIRED` و عدم retry برای سناریوهای مربوط.
- intake actor غیرقابل جعل، replay، payload متفاوت، plan متعلق به بیمار دیگر، revoke پیش از replay و race revoke پیش از commit. projection adherence و audit/idempotency با intake اتمیک‌اند و شکست تزریق‌شده هر سه را rollback می‌کند؛ پاسخ فاقد مجوز adherence مقدار آن را افشا نمی‌کند.
- درخواست/پذیرش caregiver و doctor با profile/role واقعی؛ duplicate؛ شکست audit در پذیرش و شکست legacy projection با rollback؛ رابطه جدید پس از revoke بدون consent قبلی است.
- mood در برابر symptom، activity plan متعلق به subject دیگر، measurement replay و race، withdrawal و توقف replayهای انتخاب‌شده.
- dispatch بعد از revoke بدون فراخوانی provider، privacy و FAILED واقعی بدون Push provider، و پنهان‌شدن اعلان in-app پس از حذف permission.
- CareTask create idempotent/fingerprint، revalidation پس از revoke، تأیید بیمار، ابطال تأیید با تغییر و رقابت complete/cancel.
- read گزارش تحت قفل: وقتی revoke هم‌زمان زودتر commit می‌شود، گزارش و audit موفق صادر نمی‌شود.

این فهرست **اثبات تمام عملیات** نیست. به‌طور مشخص race و IDOR تمام plan/inventory/refill/legacyها، همهٔ دریافت‌ها و retryهای اعلان، mutationهای دیگر CareTask، مسیرهای device/import، guardian و همه auditهای مشاهده حساس هنوز پوشش ندارند.

## بازتولید محدود و ایمن

فقط در محیط توسعه با PostgreSQL/Redis محلی disposable و secrets ساختگی اجرا کنید؛ هیچ‌گاه `DB_HOST` یا `DB_NAME` واقعی را به این دستورات ندهید. DB باید قبلاً با migrationهای همین نسخه آماده شده باشد. متغیرهای DB و Redis و JWT تست را جداگانه تنظیم کنید؛ برای migration baseline، DB تازه و خالی دیگری لازم است.

```bash
# در ریشه YARA_BACKEND؛ تست‌ها را برای محدودکردن حافظه سری اجرا کنید
npm ci --no-audit --no-fund
npm run build
npx tsc --noEmit --pretty false
npm test -- --runInBand
npx eslint "{src,apps,libs,test}/**/*.ts"   # عمداً بدون --fix

# فقط روی DB محلی آماده با نام yara_care_test و NODE_ENV=test:
RUN_CARE_CIRCLE_E2E=1 npx jest --config ./test/jest-e2e.json --runInBand test/care-circle-revocation-sync.e2e-spec.ts

# فقط روی DB محلی خالی اختصاصی با نام yara_care_test_legacy:
RUN_CARE_CIRCLE_MIGRATION_TEST=1 npx jest --config ./test/jest-e2e.json --runInBand test/care-circle-legacy-migration.e2e-spec.ts

# فقط روی DB خالی دیگر؛ این suite خود chain را اجرا می‌کند:
npx jest --config ./test/jest-e2e.json --runInBand test/migration-baseline.e2e-spec.ts

# فقط روی DB آزمایشی آماده و Redis آزمایشی:
npx jest --config ./test/jest-e2e.json --runInBand test/operations-integration.e2e-spec.ts
```

`NODE_ENV=test`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`, `DB_SYNCHRONIZE=false`, `REDIS_HOST`, `REDIS_PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` و `MEDICAL_DATA_KEY` باید برای محیط تست تعریف شوند. Guard suiteهای Care Circle محیط غیرمحلی یا نام اشتباه را رد می‌کند. لاگ‌های خام این اجرا در `/tmp/yara-care-*` موقت‌اند و نباید برای تولید یا گزارش دائمی تنها منبع شواهد باشند.
