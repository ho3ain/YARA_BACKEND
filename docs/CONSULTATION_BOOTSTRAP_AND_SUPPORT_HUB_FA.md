# رفع ارورهای صفحهٔ مشاوره + بازطراحی صفحهٔ پشتیبانی (APP)

زبان: فارسی · وضعیت: **انجامشده، تستشده، Commit و Push شده**
مبنای کد: Working Tree فعلی `YARA_BACKEND` / `YARA_APP`.

---

## ۱) دو اروری که گزارش کردی، دقیقاً از کجا میآمدند

### الف) `GET /consultation-commerce/entitlements → 500`
```
QueryFailedError: null value in column "quota_id" of relation
"free_trial_quotas" violates not-null constraint
```
م Migration شمارهٔ `1799900002003` نوزده جدول تجاری (`consultation_commerce.*`) را با
`quota_id uuid PRIMARY KEY` **بدون DEFAULT** ساخته بود، در حالی که موجودیتهای متناظر
`@PrimaryColumn({ type: 'uuid' })` داشتند (هیچ استراتژی تولید شناسه تعریف نشده بود).
هر `repository.save({...})` بدون شناسه ⇒ درج `NULL` ⇒ خطای ۵۰۰.

چرا قبلاً دیده نشده بود؟ چون `qa/seed-consultation-commerce.mjs` همیشه شناسهٔ صریح
میداد؛ یعنی همهٔ گیتها روی دیتابیس Seedشده سبز بودند و نقص فقط روی دیتابیس معمولی
(همان `salamat_application` ویندوز شما) ظاهر میشد. همین نقص در `GET /consultation-commerce/wallet`
هم تکرار میشد (`wallet_id` خالی).

### ب) `GET /service-catalog/service-info → 503`
```
SERVICE_TYPE_NOT_CONFIGURED: an active service type is required
```
Migration شمارهٔ `1799900002000` سرویس `text_consultation` را با `active=true` ساخت،
ولی Migrationهای سختسازی بعدی ستون `validation_status` را با پیشفرض `pending` اضافه
کردند؛ `isEffective()` فقط وضعیت `validated` را میپذیرد. همچنین هیچ ردیف تعرفهای نصب
نشده بود ⇒ بعدش `PRICING_NOT_CONFIGURED` هم میآمد. باز هم Seed QA این ردیفها را
دستی درست میکرد، ولی دیتابیس معمولی هرگز آن اسکریپتها را اجرا نکرده بود.

روی یک دیتابیس تازه که **فقط Migrationها** روی آن اجرا شده بود، هر دو ارور دقیقاً
بازتولید شد (۱۰ Fail از ۱۱ بررسی).

---

## ۲) چه اصلاح شد

| # | اصلاح | فایل |
|---|---|---|
| ۱ | ۱۹ کلید اصلی تجاری به `@PrimaryGeneratedColumn('uuid')` تبدیل شدند؛ TypeORM حالا خودش شناسه میسازد، روی هر دیتابیسی. | `src/modules/consultation-commerce/entities/commerce.entity.ts` |
| ۲ | Migration جدید `1799900002007` به همان ۱۹ ستون `DEFAULT uuid_generate_v4()` اضافه کرد (پشتیبانی از درجهای SQL خام هم). | `src/migrations/1799900002007-ConsultationBootstrapIntegrity.ts` |
| ۳ | همان Migration ردیفهای مهندسیِ فریزشده را نصب میکند: سرویس `text_consultation` فعال/تأییدشده، تعرفهٔ **۵۰۰٬۰۰۰ IRR / ۳۰۰۰ bps** با سهمهای صریح `NULL`، التیام SLA/Safety/Assignment موجود، و policyهای فنی `scanner / payment_reconciliation / notifications / files / refund / follow_up / consent` با placeholders `ADMIN_APPROVAL_REQUIRED` و فلگهای `*_pending=true`. | همان فایل |
| ۴ | `down()` کامل: حذف ردیفهای ساختهشده با شناسههای ثابت + حذف DEFAULTها. تست Up→Down→Up انجام شد. | همان فایل |
| ۵ | گیت رگرسیون تازه برای دیتابیس بدون Seed: ورود با JWT واقعی + ۱۱ بررسی HTTP/DB. | `qa/consultation-bootstrap-verify.mjs` + اسکریپت `qa:consultation-bootstrap` |
| ۶ | شمارش Migration در Verify/Seed/مستندات ۷۶ ← ۷۷ شد. | `qa/consultation-commerce-db-verify.mjs`, `qa/seed-consultation-commerce.mjs`, `qa/README.md`, `QA_README.md` |

**چیزی جعل نشد:** نه قیمت/مدت تازهای، نه سهم پلتفرم/متخصص، نه متن حقوقی/رضایت/اورژانس،
نه PSP، نه اسکنر، نه قالب اعلان، نه تأیید انتشار. `doctor_consultation` همچنان
`enabled=false` باقی ماند. پزشک در UI همچنان «به زودی» است.

> ⚠️ روی سیستم خودت حتماً یکبار `npm run migration:run` بزن تا Migration ۲۰۰۷ اعمال شود
> (سپس بکاند را ریاستارت کن). تنها ریاستارت کردن کافی نیست، چون ردیفهای کاتالوگ در
> Migration ساخته میشوند.

---

## ۳) صفحهٔ پشتیبانی APP — بازطراحی پریمیوم

- **هدر:** `<Header title="پشتیبانی" align="center" />` — عنوان وسط، **بدون زیرعنوان**.
- **ردیف ۱:** دو باکس ادیتوریال با تصاویر اختصاصی و شیک:
  `assets/images/support-pharmacist.png` + «داروساز»،
  `assets/images/support-doctor.png` + «پزشک» + نشان صادقانهٔ «به زودی».
  (تصاویر بدون متن/لوگو، هماهنگ با پالت سبزآبی یارا؛ در باندل وب هم اکسپورت شدند.)
- **ردیف ۲ — «فعالیتها»:** چهار دکمهٔ مربعی، همگی به مسیرهای **واقعی** وصلاند:
  «گفتگوهای من» ← تیکتها، «درخواستهای من» ← پروندهها، «همراهان من» ← شبکهٔ مراقبت،
  «علاقه«مندیها» ← مقالات ذخیرهشده.
- **ردیف ۳ — «خدمات بیشتر»:** همان زبان طراحی صفحهٔ تنظیمات (`ProfileGroup`): سطح سفید،
  آیکنچیپ، عنوان، فلش/نشان، خط جداکنندهٔ مویین.
  «مشاوره» **به اینجا منتقل شد**، «پشتیبانی» مرکز کامل کمک/ارتباط/تیکتها را باز میکند،
  «فروشگاه» **غیرقابلکلیک** است و «به زودی» دارد (هیچ صفحهای جعل نشد).
- تمام محتوای قدیمی پشتیبانی (ارتباطها، جستوجوی راهنما، تیکتها، کانالهای تماس)
  **حذف نشد**؛ به صفحهٔ جدید `SupportCenterScreen` (`Routes.Support.Center`) منتقل شد
  تا رگرسیونی ایجاد نشود.
- تایتلها با همان تایپوگرافی `headingSm / bold` بقیهٔ صفحات ساخته شدند؛ رنگ/شعاع/فاصله/سایه
  همگی از توکنهای تم هستند (گیت `lint:ui` صفر violation).
- **کیف پول:** آیکن کیف پول کنار آیکن پیامها در هدر «امروز» اضافه شد؛ در «پروفایل» هم
  یک دکمهٔ شناور بالا-راست اضافه شد. هر دو به `Consultation.Wallet` میروند.
- عبارت **«وضعیت اعتبارها در دسترس نیست»** بهطور کامل از کپی UI حذف شد (`copy.ts`,
  `guards.ts`, `ConsultationGatewayCard.tsx`)؛ دیگر آن حالت در صفحهٔ پشتیبانی وجود ندارد.
- ورودی ماژول همچنان **تب پشتیبانی** است، تب پنجم اضافه نشد، دکمهٔ مشاوره فقط در
  «خدمات بیشتر» است.

فایلها: `SupportScreen.tsx`, `SupportCenterScreen.tsx`, `SupportHubParts.tsx`,
`routes.ts`, `types.ts`, `SupportStackNavigator.tsx`, `TodayHeader.tsx`,
`TodayScreen.tsx`, `ProfileHomeScreen.tsx` + تستهای متناظر.

---

## ۴) گیتهای اجراشده (همه سبز)

| Gate | نتیجه |
|---|---|
| BACKEND `tsc --noEmit` / `npm run build` | ۰ خطا |
| BACKEND Jest | ۲۳۳ suite / ۱۸۳۵ تست Pass (۵ suite/۱۶ تست Skip پیشین) |
| Migration Up → Down → Up روی DB اسکرچ | ۷۷ → ۷۶ → ۷۷ ✅ |
| Seed + Verify DB (۷۷ Migration) | **۹۲ / ۹۲** |
| تست خالص Seed | **۱۷ / ۱۷** |
| `qa:consultation-bootstrap` روی DB بدون Seed | **۱۱ / ۱۱** (قبل از اصلاح: ۱ Pass / ۱۰ Fail) |
| `qa:consultation-db:api-smoke` | **۹۲ / ۹۲ / ۰ Limitation** |
| `qa:launch-e2e` | **۲۳ / ۲۳** |
| OpenAPI check | ۴۶۸ مسیر، ۰ Undocumented |
| APP `tsc --noEmit` | ۰ خطا |
| APP Jest | **۲۱۰ suite / ۱۸۴۹ تست Pass** |
| APP `lint:ui` | ۵۴۹ فایل، ۰ violation |
| APP `test:qa-seed` | **۲۷ / ۲۷** |
| `expo export --platform web` | موفق، هر دو تصویر باندل شدند |

> نکتهٔ صادقانه: در یک اجرای موازیِ کامل `jest` دو تست `progressDashboardScreen` بهدلیل
> زمانبندی Skeleton بهصورت **Flaky** Fail شدند؛ همان سوئیت بهتنهایی ۲۸/۲۸ Pass است و اجرای
> کامل با `--runInBand` روی همان کد ۲۱۰/۲۱۰ سبز شد. هیچ تستی حذف/تضعیف نشد.

---

## ۵) وضعیت تحویل

- با دستور صریح مالک، **تمام تغییرات Commit و Push شد** (دو کامیت در هر ریپو:
  کامیت اصلی کد/مستندات + کامیت شواهد Push). هشهای قطعی در
  `docs/launch-readiness/YARA_PUSH_EVIDENCE_FA.md` ثبت شده است.
  `YARA_WEBSITE` بدون تغییر ماند (`Everything up-to-date`).
- Working Tree هر چهار ریپو **clean** و `remote.origin.url` پاک و بدون توکن است.
- توکن فقط موقت در URL همان دستور `git push` استفاده شد؛ در فایلها، `.git/config`،
  remote URL و گزارشها ذخیره/چاپ نشد. توکن کلاسیک ارائهشده باید فوراً توسط مالک
  **Revoke** شود.
- حکم کلی محصول تغییر نکرد: **`READY FOR STAGING VALIDATION`** — نه Production Ready،
  نه «کاملاً امن»، نه «بدون باگ». K01–K27 و تأمینکنندگان خارجی همچنان باز/مدیریتشدهاند.
- هیچ Migration/Deployـای روی Staging/Production اجرا نشد.
