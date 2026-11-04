# Care Circle — Threat Model و یافته‌ها

هر ردیف با شناسهٔ یکتا، سناریوی حمله، نحوهٔ بازتولید، ریشه، اصلاح و تست بازگشتی ثبت شده است. `PASS` یعنی تست اجراشده در همین مأموریت و در `docs/audit/evidence/master-security-2026-11-04/` موجود است.

## یافته‌های اصلاح‌شده

### CC-F-01 — IDOR در اتصال installation به حساب (`POST /auth/device/link`)
- **شدت:** Critical (حریم خصوصی/مالکیت داده).
- **سناریو:** مهاجم با هر حساب معتبر و دانستن/حدس `principal_id` (UUID) درخواست را می‌فرستد؛ سرور بدون هیچ اثباتی آن installation را به حساب او متصل و jobهای صادرات بدون مالک را به او منتقل می‌کرد (سابقه و سهمیهٔ صادرات قربانی).
- **بازتولید:** `test/account-lifecycle.e2e-spec.ts` → «requires proof of the installation secret…» **قبل از fix**: انتظار ۴۰۱، دریافت ۲۰۰ (`docs/audit/evidence/master-security-2026-11-04/device-link-before.log`).
- **ریشه:** `linkToUser(principalId, userId)` هیچ secret نمی‌خواست؛ «JWT = اثبات حساب» با «اثبات کنترل installation» اشتباه گرفته شده بود؛ همچنین `UPDATE data_export_jobs` جدا از ثبت link و بدون lock اجرا می‌شد.
- **اصلاح:** الزام `install_secret` (body یا هدر)، مقایسهٔ timing-safe با hash ذخیره‌شده، `401` یکسان برای missing/unknown/wrong، `409 INSTALL_ALREADY_LINKED` برای حساب دیگر، انجام link + انتقال jobها در یک transaction با `FOR UPDATE`.
- **تست بازگشتی:** همان suite (۱۴/۱۴ سبز) شامل claim هم‌زمان دو حساب (یکی ۲۰۰، دیگری ۴۰۹) و بررسی DB که job به همان برنده منتقل شده است. **PASS**

### CC-F-02 — DDL در boot، نقش owner را تحمیل می‌کرد
- **شدت:** High (defense-in-depth و قابلیت استقرار امن).
- **سناریو:** استقرار با نقش غیرمالک → crash در boot؛ برای بالا آمدن، تیم مجبور به استفاده از owner/superuser می‌شد؛ در آن حالت PostgreSQL RLS را bypass می‌کند و لایهٔ دفاعی حذف می‌شود.
- **بازتولید:** `runtime-restricted-before.log`: `QueryFailedError: must be owner of table records` (exit=1) با `DB_USERNAME=yara_runtime`.
- **اصلاح:** `RlsInitializerService` سه حالت دارد: owner → اعمال پالیسی با هشدار صریح که این نقش RLS را bypass می‌کند؛ restricted → فقط verify (وجود ۶ policy + `relrowsecurity` + نبود `BYPASSRLS`) و در غیر این صورت **fail-closed**؛ absent → رد شدن به migration. اجرای DDL از مسیر request حذف شد.
- **تست:** unit ۶/۶ (`rls-initializer-unit.log`) و boot واقعی با نقش محدود (`runtime-restricted-after.log`، exit=0) و `test/rls-runtime-role.e2e-spec.ts` ۶/۶. **PASS**

### CC-F-03 — Refresh token در DB به‌صورت bearer خام و قطع‌شدن توکن بلند
- **شدت:** High.
- **سناریوها:** (الف) dump/backup جدول = توکن ۳۰ روزهٔ قابل استفاده؛ (ب) توکن با `jti` (≈۲۷۳ نویسه) در ستون `varchar(255)` قطع می‌شد → refresh همیشه 401 و revoke ناممکن (توکن گم‌شده هرگز پیدا نمی‌شد).
- **اصلاح:** ستون `refresh_token_hash` (SHA-256)، backfill در migration، NOT NULL + unique index، حذف ستون plaintext؛ lookup/rotation/logout بر پایهٔ hash؛ `down` عمداً plaintext را بازنمی‌گرداند.
- **تست:** `test/auth-session-security.e2e-spec.ts` ۵/۵ (digest، عدم وجود ستون plaintext، rotation و ابطال توکن قبلی، توکن > ۲۵۵، logout، توکن با secret اشتباه). **PASS**

### CC-F-07 — رقابت claim دو حساب روی یک installation
- **شدت:** Medium.
- **سناریو:** دو حساب هم‌زمان secret یک installation را می‌فرستند؛ بدون lock هر دو «موفق» می‌شدند و مالکیت jobها نامعین می‌ماند.
- **اصلاح/تست:** transaction + `pessimistic_write` + ۴۰۹ برای بازنده؛ تست هم‌زمان در `account-lifecycle` (یکی ۲۰۰/`linked:true`، دیگری ۴۰۹) و بررسی DB. **PASS**

### CC-F-04 — بازنویسی قرارداد OpenAPI توسط generator
- **شدت:** Medium (یکپارچگی قرارداد/مستندات).
- **سناریو:** `npm run openapi:generate` بدون `OPENAPI_OUTPUT` فایل curated را با خروجی Swagger جایگزین می‌کرد و توضیحات مجوز/idempotency را از بین می‌برد.
- **اصلاح:** guard در `scripts/build-openapi-spec.ts`؛ بازگردانی و تکمیل قرارداد (۳۰۵ path، `npm run openapi:check` سبز با ۰ undocumented/۰ mismatch).
- **تست:** `openapi-check.log` (exit=0) و `npm run openapi:validate-paths`. **PASS**

### CC-F-05 — آسیب‌پذیری وابستگی‌ها
- **شدت:** Medium (۲ Critical، ۶ High در ابتدا).
- **اصلاح:** `npm audit fix` غیرشکننده (بدون ارتقای major): Criticalها صفر شدند؛ High از ۶ به ۳ رسید (از جمله `nodemailer` که fix آن major است و **بدون تأیید انجام نشد**).
- **شواهد:** `npm-audit-full.json`, `npm-audit-high-critical.json`, `npm-audit-fix.log`؛ پس از ارتقا build و typecheck سبز.

### CC-F-08 — مسیر مستندناموجود `/communication`
- **شدت:** Low.
- **اصلاح:** از قرارداد حذف شد؛ runtime هیچ route ندارد (`runtime-registrations.json`).

### CC-F-09 — بدهی Lint در scope امنیتی
- **شدت:** Medium (کیفیت/نگهداشت، نه آسیب‌پذیری مستقیم).
- **اندازه‌گیری:** scope `security+auth+account-data`: **۲۸۵ → ۱۰۷** خطا؛ `test/account-lifecycle.e2e-spec.ts`: **۳۴۵ → ۵۵**؛ فایل‌های جدید (۵ تست/سرویس) **۰ خطا**. باقی موارد از قواعد `require-await`/`no-base-to-string` در specهای قدیمی است و فهرست آن در `lint-summary.txt` ثبت شده.

### CC-F-10 — چرخش refresh token می‌توانست همان توکن قبلی را بازگرداند
- **شدت:** Medium (replay window).
- **سناریو:** `jwt.sign` بدون `jti` برای همان کاربر در همان ثانیه، توکن یکسان تولید می‌کند؛ در refresh، ردیف قبلی حذف و ردیفی با hash همان رشته ساخته می‌شد، بنابراین توکن «باطل‌شده» دوباره معتبر می‌ماند و replay ممکن بود.
- **بازتولید:** `test/auth-session-security.e2e-spec.ts` → `rotated.refresh_token` برابر `user.refresh` شد (شکست تست پس از اصلاح ذخیرهٔ hash؛ `auth-session-security-final.log`).
- **اصلاح:** افزودن `jti: randomUUID()` به refresh token در login و rotation؛ هر توکن یکتا و قابل ابطال.
- **تست بازگشتی:** همان suite ۵/۵ (`auth-session-security-final2.log`): توکن جدید متمایز، توکن قبلی پس از rotation و پس از logout رد می‌شود.

## یافته‌های باز

### RLS-CTX-01 — context مربوط به RLS در HTTP به transaction گره نخورده (High, OPEN)
- **سناریو/شاهد:** `SET LOCAL` در `DbContextMiddleware` داخل autocommit اجرا می‌شود؛ کوئری بعدی روی connection دیگری از pool اجرا می‌شود و context ندارد. با نقش `yara_runtime`، `GET /measurement/records` برای بیمار دارای داده، **۰ رکورد** برمی‌گرداند (`[rls] own rows visible over HTTP with runtime role: 0`) در حالی که همان داده در transaction با context همان بیمار دیده می‌شود.
- **تأثیر:** (الف) نشت مشاهده نشد (fail-closed)؛ (ب) قابلیت با نقش runtime شکسته است؛ (ج) هر مصرف‌کنندهٔ آیندهٔ کوئری بدون scope اپلیکیشنی به رفتار context وابسته خواهد بود.
- **اصلاح پیشنهادی (نیازمند بازطراحی مورد تأیید):** اجرای هر read/write حساس در یک transaction با `set_config('app.user_id', …, true)` روی همان QueryRunner/EntityManager (با AsyncLocalStorage)، یا نقش DB سخت‌گیرانه با view امن. تا آن زمان RLS در HTTP **اثبات‌نشده** است.

### سایر OPENها
- Notification/outbox: crash پس از پذیرش provider، timeout، reconciliation، dead-letter و exactly-once (ر.ک `docs/audit/CARE-CIRCLE-NOTIFICATION-OUTBOX-READINESS.md`).
- Follow-up: مجوز بدون مسیر اجرایی.
- Provenance: `system`، device/imported معتبر، receive time.
- Guardian/بدون حساب: Decision Required.
- انتقال دارو با سوابق: غیرفعال/Decision Required.
- Audit denial و retention/access.
- پوشش رفتاری کامل همهٔ ۳۰۶ operation دامنه.
