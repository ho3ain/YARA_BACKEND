# Care Circle — Final Verification (Freeze Evidence)

- **محیط:** PostgreSQL 17.11 روی `127.0.0.1:55439` (cluster موقت `/tmp/yara-master-pg`)، Redis 8.0.2 روی `127.0.0.1:56379`، Node 20.20.2، npm 10.8.2، Debian، ۲GB RAM.
- **DBها:** همه `yara_care_test*` و disposable (`yara_care_test`, `_final`, `_account`, `_acct2`, `_refresh`, `_notify`, `_restricted`, `_legacy`). هیچ داده واقعی استفاده نشد.
- **نقش runtime آزمون RLS:** `yara_runtime` (`NOSUPERUSER`, `NOBYPASSRLS`, بدون مالکیت)؛ rest با نقش `yara_test`.
- **لاگ‌ها:** `docs/audit/evidence/master-security-2026-11-04/`؛ manifest: `freeze-manifest.txt`.

## ۱. Baseline (قبل از تغییرات این مأموریت)

| Gate | Command | Exit | نتیجه |
|---|---|---|---|
| install | `npm ci --no-audit --no-fund` | 0 | 848 package / ۱۵s |
| build | `npm run build` | 0 | ۱۷s |
| typecheck | `npx tsc --noEmit -p tsconfig.json` | 0 | ۰ خطا |
| migration | `npm run migration:run` (۲ DB) | 0 | ۶۳ migration |
| Care Circle E2E | `npx jest --config test/jest-e2e.json --runInBand --runTestsByPath test/care-circle-revocation-sync.e2e-spec.ts` | 0 | **۴۳/۴۳** |
| runtime inventory | `OPENAPI_OUTPUT=… npm run openapi:generate` | 0 | ۳۰۵ path / ۳۷۴ op |
| boot با نقش محدود | همان با `DB_USERNAME=yara_runtime` | **1** | `must be owner of table records` → CC-F-02 |

## ۲. بازتولید یافته‌ها قبل از اصلاح

| یافته | Command | Exit | شاهد |
|---|---|---|---|
| CC-F-01 | jest `account-lifecycle` با `--testNamePattern='requires proof of the installation secret'` | **1** | 401 انتظار / 200 دریافت؛ `device-link-before.log` |
| CC-F-03 | اجرای اول همان suite جدید | **1** | توکن چرخش‌یافته برابر توکن قبلی؛ `auth-session-security-final.log` |
| CC-F-02 | generator با نقش محدود | **1** | `must be owner of table records`؛ `runtime-restricted-before.log` |
| CC-F-04 | `openapi:generate` بدون `OPENAPI_OUTPUT` | 0 | بازنویسی قرارداد؛ guard افزوده شد |

## ۳. Gateهای نهایی (پس از آخرین تغییر کد)

| Gate | Command | Exit | Passed / Total | Duration | Log |
|---|---|---|---|---|---|
| clean install | `npm ci --no-audit --no-fund` | 0 | — | ۱۵s | `npm-ci-final.log` |
| build | `npm run build` | 0 | — | ۱۸s | `build-final2.log` |
| typecheck | `npx tsc --noEmit -p tsconfig.json` | 0 | ۰ خطا | ۱۷s | `typecheck-final2.log` |
| migration (fresh) | `npm run migration:run` روی `yara_care_test_final` | 0 | ۶۴ migration | ۱۳s | `migration-final.log` |
| Jest کامل | `npx jest --runInBand` | **0** | **200/200 suite، 1626 pass، 16 skip** | ۸۱s | `jest-full-freeze.log` |
| Care Circle E2E | jest `--config test/jest-e2e.json --runInBand` | 0 | **43/43** | ~۱۰s | `care-circle-e2e-final2.log` |
| account lifecycle | همان | 0 | **14/14** | ۴s | `account-lifecycle-final.log` |
| auth session | همان | 0 | **5/5** | ۳s | `auth-session-security-final2.log` |
| RLS نقش غیرمالک | همان با `yara_runtime` | 0 | **6/6** | ۳s | `rls-runtime-role-final.log` |
| notification truth | همان | 0 | **6/6** | ۳s | `notification-final.log` |
| legacy migration | همان با `RUN_CARE_CIRCLE_MIGRATION_TEST=1` | 0 | **3/3** | ۴s | `legacy-final4.log` |
| OpenAPI | `npm run openapi:check` | 0 | 305/305، 0 undocumented، 0 mismatch | ۳s | `openapi-check-final.log` |
| RLS initializer unit | `npx jest … rls-initializer.service.spec.ts` | 0 | **6/6** | ۴s | `rls-initializer-unit.log` |
| OpenAPI contract spec | `npx jest src/openapi-contract.foundation.spec.ts` | 0 | **3/3** | ۱s | `openapi-contract-foundation.log` |
| npm audit | `npm audit --json` | 1 (وجود vuln) | Critical ۲→0؛ High ۶→3 | ۳s | `npm-audit-full.json` |
| lint scope امنیتی | eslint روی `security/auth/account-data` | 1 | **285 → 105** (همه pre-existing) | ۱۲s | `lint-scope-final.txt` |

هیچ فرمانی با `--forceExit` اجرا نشد. تست‌های skip فقط ۱۶ تست baseline (`BLOCKED_ENVIRONMENT`/env-gate) هستند و به‌عنوان pass شمرده نشده‌اند؛ زیرمجموعهٔ مرتبط با این مأموریت با env اختصاصی اجرا و نتیجهٔ آن در جدول بالا ثبت شده است.

## ۴. آنچه در این gate **اجرا نشد** (صریح)

- اجرای یکپارچهٔ همهٔ ۱۹ suite E2E (محدودیت حافظه در تلاش قبلی `Killed` شد)؛ فقط suiteهای مرتبط اجرا شدند.
- lint سراسری مخزن (baseline ۷۳۱۳ error/۴۱۴ warning)؛ shardهای scope و فایل‌های تغییریافته اجرا شدند.
- provider واقعی اعلان، deploy، migration روی داده واقعی، commit و push (خارج از دامنه/ممنوع).

## ۵. Freeze

- `HEAD = f3ded397…` روی `main`؛ تغییرات working tree و **commit نشده**.
- manifest شامل sha256 هر فایل تغییریافته/جدید و `git diff --check`: `freeze-manifest.txt`.
- پس از Freeze فقط مستندات نوشته شده‌اند (بدون تغییر کد).

## ۶. حکم

`NOT READY` — سه P0 (`CC-F-01/02/03`) و دو Medium (`CC-F-04/10`) بستهٔ اثبات‌شده‌اند؛ اما `RLS-CTX-01`، ایمنی کامل outbox، و تصمیم‌های DR-01/02/03/06/07 باز هستند و ادعای آمادگی تولید مجاز نیست.
