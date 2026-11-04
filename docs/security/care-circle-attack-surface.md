# Care Circle — Attack Surface

منبع اعداد: اجرای واقعی برنامه (`npm run openapi:generate`) در ۲۰۲۶-۱۱-۰۴ و خروجی `docs/audit/evidence/master-security-2026-11-04/`:
`runtime-openapi.yaml` (۳۰۵ path، ۳۷۴ operation)، `runtime-registrations.json` (۷۵۹ ثبت Express شامل middleware)، `docs/audit/CARE-CIRCLE-ROUTE-INVENTORY.csv` (۳۷۴ operation از AST، ۳۰۶ در دامنهٔ Care Circle).

## ۱. ورودی‌های HTTP

| گروه | تعداد / مسیر | احراز هویت | نکتهٔ امنیتی |
|---|---|---|---|
| `auth/*` | ورود/OTP/refresh/logout/dev-login/device | ترکیبی | `dev-login` و OTP ثابت پشت دو شرط (`NODE_ENV!=production` و `AUTH_DEV_BYPASS=true`). refresh اکنون digest-based. |
| `medication/*` | دارو، پلن، intake، inventory، refill، catalog | `JwtAccessGuard` + `RolesGuard` + `PatientAccessService` | چند مسیر فقط pre-check دارند؛ جزئیات در ماتریس مسیرها. |
| `measurement/*` | plans, records | JWT + Roles + PatientAccess + RLS (DB) | RLS با نقش runtime در HTTP اثبات نشده (RLS-CTX-01). |
| `activity/*`, `symptom/*` | plans/logs/mood | JWT + Roles + PatientAccess | خلق/علائم پیش‌فرض خاموش و مجوز مستقل. |
| `care-tasks/*` | ۷ operation | JWT + رابطه/رضایت/مجوز + idempotency | approval بیمار فقط توسط بیمار واقعی. |
| `care-reports/*`, `report/*`, `progress/*`, `medication-adherence/*` | گزارش/ adherence / export | JWT + `view_reports` / `view_adherence` مستقل | مسیرهای legacy جدا از ReportAccess بررسی شده‌اند؛ برخی OPEN. |
| `relationship-consents/*` | ۳ operation | JWT + subject واقعی | grant/withdraw فقط توسط بیمار موضوع. |
| `notification/*` | inbox, preferences, dispatch admin | JWT + `notification-authorization` | متن خارجی health-neutral؛ provider واقعی ندارد. |
| `account/*`, `auth/device/*` | export, erase, install | JWT یا install secret | **CC-F-01 اصلاح‌شده**: link نیازمند اثبات secret است. |
| `pharmacy/*` (سه مسیر legacy در medication controller) | 3×501 | JWT/role | `NOT IMPLEMENTED` عمدی؛ نباید موفق شمرده شود. |

## ۲. Middleware / Guard / Interceptor

- `RequestIdMiddleware` (همهٔ مسیرها): فقط correlation، بدون تصمیم دسترسی.
- `DbContextMiddleware` (همهٔ مسیرها): `set_config('app.user_id', …, true)` در autocommit → **به transaction کوئری گره نمی‌خورد**؛ مستند در RLS-CTX-01. هیچ‌گاه قبل از JWT تصمیم دسترسی نمی‌گیرد (فقط مقدار می‌نویسد).
- `IdempotencyMiddleware` (فقط مسیرهای صریح): pass-through؛ تضمین واقعی فقط در endpointهای دارای idempotency دامنه‌ای.
- `ThrottlerGuard` سراسری (APP_GUARD) با محدودیت IP؛ وابسته به `trust proxy` صحیح.
- `JwtAccessGuard`/`JwtRefreshGuard`, `RolesGuard`, `PermissionGuard`, `InstallOrJwtGuard` — نقطهٔ تصمیم؛ JWT access وضعیت کاربر را از DB می‌خواند (suspend و password change).
- هیچ Interceptor یا WebSocket/Gateway فعالی برای داده‌های Care Circle یافت نشد (`@WebSocketGateway` صفر).

## ۳. مسیرهای غیر-HTTP (پس‌زمینه)

| نوع | نمونه | ریسک |
|---|---|---|
| Bull/BullMQ processors و cron (۱۱ فایل) | notification worker/cron، reminder scheduler، adherence | payload قدیمی، claim/lease، crash و duplicate |
| Offline replay | intake/measurement/activity/symptom/CareTask/inventory event | باید مجوز جاری را دوباره بررسی کند (مسیرهای آزموده انجام می‌دهند) |
| startup jobs | `RlsInitializerService`, seedها | DDL/DML در boot: اکنون فقط با نقش owner و صرفاً پالیسی، در غیر این صورت verify/fail-closed |
| scripts | `scripts/*.ts` (seed, invoice-orphans, openapi) | خارج از runtime HTTP |

## ۴. سطح داده و SQL

- ۱۰۷ entity در schemaهای `auth`, `user_profiles`, `public(connections)`, `medication`, `measurement`, `activity`, `symptom`, `routine`, `reminder`, `notification`, `audit`, `content`, `pharmacy`.
- ۲۴ فایل دارای `dataSource.query`/`manager.query`/`createQueryRunner`؛ همه با پارامتر پرس‌وجو یا شناسه‌های داخلی نوشته شده‌اند، اما هر مسیر raw SQL باید در بازبینی جداگانه تأیید شود.
- RLS فقط روی `measurement.records` و `measurement.record_components` نصب است؛ سایر جداول حساس به application authorization وابسته‌اند (پیشنهاد: گسترش تدریجی با migration جداگانه).
- دادهٔ پزشکی رمزنگاری‌شده: snapshot پاسخ CareTask با AES-GCM (`MEDICAL_DATA_KEY`).

## ۵. مسیرهای حساس و وضعیت پوشش تست

| مسیر | تست HTTP/JWT/DB | وضعیت |
|---|---|---|
| `/care-tasks*` | `test/care-circle-revocation-sync.e2e-spec.ts` (create/assign/complete/cancel/confirm/race/deadlock/rollback) | جزئیات در `docs/audit/CARE-CIRCLE-CARETASK-VERIFICATION.md` |
| `/measurement/records*` | همان فایل + `test/rls-runtime-role.e2e-spec.ts` | اپلیکیشن PASS؛ RLS HTTP OPEN |
| `/care-reports/*` | همان فایل (intake/adherence/permission/race) | PASS برای دو endpoint جدید |
| `/relationship-consents/*` | همان فایل | PASS برای grant/withdraw/version/scope |
| `/auth/device/link` | `test/account-lifecycle.e2e-spec.ts` | PASS پس از اصلاح |
| `/auth/refresh`,`/auth/logout` | `test/auth-session-security.e2e-spec.ts` | PASS پس از اصلاح |
| سایر مسیرهای medication/plan/inventory/refill/activity/symptom legacy | فقط بخشی | **OPEN** — فهرست در ماتریس مسیرها |

## ۶. خارج از سطح حمله (تصریح)

- provider خارجی Push/SMS/SMTP: در این مخزن adapter/credential واقعی وجود ندارد؛ فقط logging transport و failure واقعی provider پیکربندی‌نشده تست شده است.
