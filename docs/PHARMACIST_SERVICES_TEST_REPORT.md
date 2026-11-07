# گزارش تست نهایی — Final Hardening

> تمام اعداد زیر خروجی واقعی اجرای نهایی هستند؛ Evidence در `qa/pharmacist-services-runtime-evidence.json` و لاگها در `/tmp/jest-*-final.txt` همان اجرا ثبت شدهاند.

## Baseline

HEAD `939785d`: ۲۰۴ suite pass / ۵ skip؛ ۱۶۴۷ تست pass / ۱۶ skip. بعد از اسپرینت قبل: ۲۱۹ suite pass / ۱۷۳۹ تست pass. هیچ تستی حذف/skip/تضعیف نشد.

## تستهای جدید Hardening

- `financial-hardening.spec.ts`: state machine، ledger append-only و dedupe.
- `policy-registry.spec.ts`: validation، effective date، snapshot hash، readiness.
- `attachment-scan.spec.ts`: quarantine، scanner unconfigured fail-closed، retry، dedupe، invalid transitions.
- `ops.spec.ts`: health/readiness، counters، job-failures، consent metadata.
- `security-hardening.spec.ts`: Authorization Matrix، mass assignment، response leakage، unsafe logging/static checks.
- تستهای تقویتشده `payment-security.spec.ts`: callback متناقض/همزمان، partial refund، reconciliation idempotent، expiry.
- تستهای تقویتشده `file-signature.spec.ts`, `outbox.spec.ts`, `workflow/assignment/SLA/integration`: metrics، scan lifecycle، admin RLS، policy snapshots، delivery attempts.

## PostgreSQL Runtime — اجرا شده

دستور: `npm run test:pharmacist-runtime` روی PostgreSQL 17.11. شواهد: `qa/pharmacist-services-runtime-evidence.json`.

- ۷۱ Migration، ordered، idempotent، rollback، re-apply، legacy data preservation، failure injection و recovery: Pass.
- ۳۴ جدول، ۷۷ FK، ۴۲ CHECK، ۵۹ Unique/Primary، ۹۹ Index، ۳۴/۳۴ FORCE RLS.
- RLS: Patient A/B، Pharmacist assigned/unassigned، Admin with/without permission، Worker، unauthenticated، child/join، context cleanup، savepoint، concurrent pool: Pass.
- Concurrency: دو Offer claim → ۱ برنده؛ stale Case version → ۰؛ duplicate payment/refund/message/outbox → ۲۳۵۰۵؛ rollback بدون ردیف نیمهکاره: Pass.

## Quality Gates

`tsc --noEmit`, `npm run build`, `npx prettier --check`, `npx eslint <فایلهای جدید/تغییریافته>`, `npm run openapi:check`, `openapi-diff`, `npx jest` و runtime script اجرا میشوند؛ نتایج قطعی در `PHARMACIST_SERVICES_RELEASE_READINESS.md`. خطاهای Baseline قدیمی ESLint کل ریپو از خطاهایجدید تفکیک میشوند.

## Known Gaps / Blocked

Gateway/Sandbox، Scanner واقعی، Policy values محصولی/حقوقی، Observability/Metrics Production، staging/production verification، Settlement، Health-record read، Real-time/Medication Review/Voice/Subscriptions. Mock/TestDouble فقط برای تستداخلی و صریحاً از Production جدا است. Migration/Deploy روی داده واقعی انجام نشد.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

Baseline before this mission: **224 suites Pass / 5 Skip**, **1762 tests Pass /
16 Skip**, `tsc`/`build`/`openapi:check` Pass, runtime evidence 71 migrations /
34 tables. Final counts: **226 Jest suites Pass / 5 Skip**, **1789 tests Pass / 16 Skip /
0 Fail** with `npx jest --runInBand`; `tsc`, `build`, `openapi:check`,
`openapi:diff`, Prettier changed files and ESLint changed files all Pass.
OpenAPI: **405 paths, 0 Breaking / 93 Addition** against `HEAD@939785d`.
Local PostgreSQL 17.11 runtime: **72 migrations, 35 tables, 35/35 FORCED RLS**.
Whole-repo ESLint remains **7415 pre-existing errors / 349 warnings** and is
reported as Fail, not converted to Pass. Full details are recorded in
`qa/independent-finalization-evidence.json` and the Persian final report. No
test was deleted, skipped, weakened or replaced by Mock-as-runtime. Whole-repo
ESLint pre-existing failures remain reported as failures, not converted to Pass.

## Re-verification (2026-11-07)

All gates were re-executed from source after reinstalling dependencies and a
fresh local PostgreSQL 17.11: `tsc` Pass, `build` Pass, `openapi:check` Pass
(405/405 paths, 0 errors), `openapi-diff` 0 Breaking / 95 Non-breaking,
`npx jest --runInBand` **226 suites Pass / 5 Skip**, **1789 tests Pass / 16 Skip /
0 Fail**, runtime evidence 72 migrations / 35 tables / 35 FORCED RLS. A
time-dependent flake in `assignment.spec.ts` (availability weekday derived from
a fixed `NOW` while `manualAssign` used the wall clock) was found on the first
run and fixed deterministically with pinned Jest fake timers; no test was
deleted, skipped or weakened. Four stray CJK characters in the Persian final
report were corrected. Whole-repo ESLint remains 7415 pre-existing errors / 349
warnings and is still reported as Fail. Verdict: **NOT READY**.

## Consultation Commerce Verification (2026-11-07)

Re-executed from source: `tsc` Pass, `build` Pass, `openapi:check` Pass
(427/427 paths, 0 errors, 0 undocumented, 0 method mismatches, 300 warnings),
`openapi-diff` vs HEAD 0 Breaking / 120 Non-breaking / 0 Ambiguous,
`npx jest --runInBand` **229 suites Pass / 5 Skip**, **1810 tests Pass /
16 Skip / 0 Fail** (+3 new suites, +21 new tests), PostgreSQL 17.11 runtime
**73 migrations / 35 old tables + 19 new tables / 35 + 19 FORCED RLS**,
Prettier 138 files Pass, ESLint 112 changed TS files 0 errors.
Whole-repo ESLint remains 7415 pre-existing errors / 349 warnings and is
reported as Fail. New independent evidence:
`qa/consultation-commerce-evidence.json`. Verdict: **NOT READY**.

## Finalization verification (2026-11-07)

`npx jest --runInBand` **230 suites Pass / 5 Skip**, **1814 tests Pass / 16 Skip /
0 Fail**; `tsc`/`build` Pass; `openapi:check` 428/428, 0 errors; `openapi-diff`
0 Breaking / 121 Non-breaking; PostgreSQL 73 migrations, 19 FORCE-RLS commerce
tables, pricing catalog converged; Prettier 145 files and ESLint 115 changed TS
files 0 errors. Whole-repo ESLint 7415/349 pre-existing, reported as Fail.
Verdict: `READY FOR FRONTEND DEVELOPMENT / NOT READY FOR PRODUCTION`.
