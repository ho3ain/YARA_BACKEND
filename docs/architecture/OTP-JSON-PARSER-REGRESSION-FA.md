# رفع رگرسیون ورود OTP و خواندن JSON درخواست‌ها

## علت دقیق

در تغییر قبلیِ پروفایل عمومی (`f773c0c`)، برای افزایش سقف رزومه فقط این middleware در `main.ts` نصب شده بود:

```ts
app.use('/professionals/me', json({ limit: '512kb' }));
```

Nest ExpressAdapter قبل از نصب parser پیش‌فرض، تابع‌های middleware موجود را با **نام تابع** بررسی می‌کند، نه مسیر mount. وجود `jsonParser` بالا باعث می‌شد Nest تصور کند parser سراسری JSON قبلاً نصب شده است؛ در حالی که تنها `/professionals/me` بدنهٔ JSON داشت. نتیجه برای مسیرهای دیگر `req.body` خالی بود.

- اپ شمارهٔ معمول را به `+98…` تبدیل می‌کرد و payload درست `{phone}` می‌فرستاد؛ مشکل اصلی فرمت شماره یا baseURL نبود.
- `POST /auth/phone/request-otp`: سه خطای هم‌زمان `phone should not be empty`، `phone must be a string` و `Invalid phone number format`؛ پاسخ ۴۰۰ با **content-length دقیقاً ۳۰۴**، مطابق لاگ گزارش‌شده.
- `POST /auth/refresh`: guard نمی‌توانست `refresh_token` را از body بخواند؛ حتی توکن معتبر هم با ۴۰۱ رد می‌شد.
- درخواست OTP به AuthService نمی‌رسید؛ بنابراین حتی با تنظیم درست چاپ کنسول، کدی تولید/چاپ نمی‌شد.
- این اشکال فقط مخصوص OTP نبود و می‌توانست سایر endpointهای JSON را نیز خراب کند.

این رگرسیون مربوط به تنظیم parser اضافه‌شده در تغییر قبلی ما بود؛ کوچک‌کردن عنوان‌ها یا فیلترهای ظاهری Hub علت آن نبودند. تست‌های قبلی که صرفاً controllerها را bootstrap می‌کردند، middleware سراسری `main.ts` را پوشش نمی‌دادند.

## اصلاح

`src/config/request-body.config.ts` به همان bootstrap اصلی متصل شد:

1. JSON با سقف **۵۱۲ KiB** فقط روی `/professionals/me`؛
2. JSON سراسری با سقف معمول **۱۰۰ KiB**، صریح و مستقل از تشخیص خودکار Nest؛
3. URL-encoded با همان سقف معمول؛
4. تبدیل خطاهای شناخته‌شدهٔ parser به پاسخ استاندارد امن، پیش از اینکه Nest خطای SyntaxError را تبدیل کند.

JSON خراب ۴۰۰، حجم بیش از حد ۴۱۳ و charset/encoding پشتیبانی‌نشده ۴۱۵ می‌گیرند؛ بدنه یا قطعهٔ حساس JSON در پاسخ خطا منعکس نمی‌شود. برای رفع رگرسیون نه اعتبارسنجی OTP تضعیف شد، نه guard برداشته شد و نه سقف همهٔ درخواست‌ها به ۵۱۲ KiB افزایش یافت.

## چاپ OTP برای ورود محلی فعلی

چاپ کد تصادفی واقعی از قبل در AuthService وجود داشت؛ مشکل اصلی مانع رسیدن درخواست به آن می‌شد. اکنون مسیر کامل با آن تست شده است. در محیط توسعه، با تنظیم زیر کد در کنسول بک‌اند چاپ می‌شود؛ شماره همچنان ماسک می‌ماند و کد داخل پاسخ HTTP قرار نمی‌گیرد.

در `.env` **محلی خودتان**:

```dotenv
NODE_ENV=development
AUTH_OTP_CONSOLE=true
AUTH_DEV_BYPASS=false
SMS_PROVIDER=none
```

سپس بک‌اند را ری‌استارت کنید (`npm run start:dev`). `git pull` فایل `.env` موجود شما را تغییر نمی‌دهد. در `.env.example` محلی، چاپ کنسول اکنون صریحاً فعال است؛ این فایل جایگزین خودکار تنظیمات ماشین شما نیست.

- در لاگ، خط `[DEV-OTP]` حاوی کد تولیدشدهٔ همان درخواست است؛ کد ثابت فرض نکنید.
- کد با bcrypt ذخیره می‌شود، ۵ دقیقه اعتبار دارد و پس از تأیید دوباره قابل استفاده نیست.
- حالت عمدی توسعه با `delivery=DEV_CONSOLE` ثبت می‌شود؛ در این حالت نبود SMS provider هشدار اشتباه ایجاد نمی‌کند.
- در `NODE_ENV=production` کد چاپ نمی‌شود، حتی اگر `AUTH_OTP_CONSOLE=true` باشد. محیط تولید برای رفع این باگ به development تبدیل نشود.
- این اصلاح SMS واقعی راه‌اندازی نمی‌کند و هیچ provider واقعی در این آزمون‌ها فراخوانی نشده است.

## شواهد

تست جدید `src/config/request-body.http.spec.ts` از Express/Nest، AuthController، AuthService، bcrypt و JWT واقعی استفاده می‌کند؛ فقط repositoryهای دیتابیس در حافظه‌اند. از همان تابع تنظیم parser که در `main.ts` استفاده می‌شود بهره می‌گیرد، نه mock کردن مسیر موفق OTP.

۱۷ تست شامل:

- بازتولید ۴۰۰ قدیمیِ دقیقاً ۳۰۴ بایتی و ۴۰۱ قدیمیِ refresh با توکن معتبر؛
- دریافت درخواست JSON، تولید/چاپ کد واقعی، تطبیق bcrypt و تأیید یک‌باره؛
- refresh موفق، چرخش توکن و رد توکن قبلی؛
- POST/PUT/PATCH/DELETE خارج از مسیر رزومه و form-urlencoded؛
- پذیرش رزومهٔ بالاتر از ۱۰۰ KiB، رد بالاتر از ۵۱۲ KiB، حفظ سقف ۱۰۰ KiB سایر مسیرها؛
- JSON خراب، charset نامعتبر و خطای امن بدون افشای متن حساس؛
- اعتبارسنجی payload نامعتبر، رد refresh واقعاً نامعتبر، و ممنوعیت چاپ OTP در production.

آزمون متمرکز با تست‌های امنیت OTP، سرویس/کنترلر احراز هویت و فیلتر خطا: **۵ suite / ۵۸ تست PASS**.

نتیجهٔ نهایی:

- Build بک‌اند: PASS.
- Lint تمام فایل‌های TypeScript تغییرکرده/جدید: PASS، بدون error/warning قواعد.
- کل بک‌اند: **۲۳۷ suite / ۱۸۹۱ تست PASS**؛ ۵ suite / ۱۶ تست skipped قبلی حفظ شدند.
- TypeScript اپ: PASS؛ آزمون‌های مرتبط ورود و API اپ: **۶ suite / ۵۱ تست PASS**.
- آزمون‌های فوق پس از اصلاح و به‌صورت ترتیبی اجرا شدند؛ اجرای هم‌زمان اولیهٔ typecheck دو پروژه در این محیط محدود به نتیجه نرسید و به‌عنوان PASS شمرده نشده است.

دستورهای بازتولید (ترتیبی، برای محیط با حافظهٔ محدود):

```sh
npm run build
npx jest --runInBand src/config/request-body.http.spec.ts src/modules/auth/auth-otp-security.spec.ts src/modules/auth/auth.service.spec.ts src/modules/auth/auth.controller.spec.ts src/common/filters/all-exceptions.filter.spec.ts
npm test -- --runInBand
```

کد APP و PANEL برای این اصلاح تغییر نکرد. هیچ migration، seed، تغییر دادهٔ واقعی، deploy یا درخواست OTP به شمارهٔ واقعی اجرا نشده است. آزمون روی گوشی/سرور شخصی گزارش‌دهنده در دسترس این محیط نیست؛ نتیجهٔ فوق آزمون HTTP محلی با repository آزمایشی است، نه ادعای تست روی آن دستگاه.

۴۰۱ برای نشست واقعاً منقضی/نامعتبر باید حفظ شود؛ رفع باگ به معنی تبدیل همهٔ پاسخ‌های ۴۰۱ به موفقیت نیست.
