# Gap Analysis و Remediation Matrix نهایی

## Root Cause خلاصه

گپهای دور قبل عمدتاً از «قرارداد بدون لایه اجرایی/عملیاتی» ناشی میشدند: Scanner interface بدون چرخه Quarantine، Payment adapter بدون Ledger/Callback/State Machine، Policyها بدون effective date/validation/snapshot، RLS policy بدون اعمال admin context، Outbox بدون DLQ/Attempt، Metrics بدون پیادهسازی، و نبود PostgreSQL زنده برای اثبات.

| ID   | گپ / Root Cause                  | اصلاح                                                                    | شاهد                    | وضعیت                                          |
| ---- | -------------------------------- | ------------------------------------------------------------------------ | ----------------------- | ---------------------------------------------- |
| G-01 | Migration فقط static بود         | Runtime script + PostgreSQL 17.11 + rollback + failure injection         | evidence JSON           | Verified Locally                               |
| G-02 | RLS فقط policy تعریف شده بود     | RLS v2 + admin/worker GUC + ۳۴/۳۴ FORCE + تست منفی/مثبت                  | runtime                 | Verified Locally                               |
| G-03 | فایل بلافاصله دانلود میشد        | Quarantine lifecycle + scanner adapter fail-closed + clean-only download | attachment-scan.spec    | Implemented/Tested؛ Scanner Production Blocked |
| G-04 | وضعیت مالی مبهم                  | ۸ وضعیت + transition matrix + ledger + callback ledger + reconciliation  | payment/financial specs | Implemented/Tested                             |
| G-05 | Callback جعلی/تکراری             | verifyCallback + hash ledger + idempotency + conflict reject             | payment-security        | Implemented/Tested                             |
| G-06 | Policy پراکنده/غیرنسخهدار        | PolicyRegistry + effective_from + validation + snapshot                  | policy-registry.spec    | Implemented/Tested                             |
| G-07 | Consent history قابل تغییر       | case_consent_events append-only + purpose/text version                   | integration             | Implemented/Tested                             |
| G-08 | Outbox بدون DLQ/Attempt          | attempts + dead_letter + aggregate_seq + template version                | outbox.spec             | Implemented/Tested                             |
| G-09 | Metrics فقط در doc               | counters پایدار + OpsController + readiness                              | ops.spec                | Implemented/Tested Locally                     |
| G-10 | APP/PANEL endpointهای ناقص       | assignment/refund-status/consents/job-failures/metrics/health/readiness  | OpenAPI 385 paths       | Implemented/Documented                         |
| G-11 | Gateway واقعی نداریم             | Adapter/Contract کامل،Production Unconfigured باقی ماند                  | Decision Register       | Blocked External                               |
| G-12 | Scanner واقعی نداریم             | Adapter/Quarantine کامل،Production Unconfigured باقی ماند                | Decision Register       | Blocked External                               |
| G-13 | Policy تجاری/حقوقی تاییدنشده     | Decision Register با گزینهها و safe default                              | docs                    | Blocked Product/Legal                          |
| G-14 | Observability/Metrics Production | counters محلی + runbook/alert definitions                                | docs/ops                | Verified Locally؛ Production Not Verified      |

## P0/P1/P2/P3

- P0 باز: Gateway/Sandbox، Scanner واقعی، Policy values تاییدشده، staging/production verification.
- P1: Metrics/Alerting Production، Settlement، Health-record read با Consent مستقل.
- P2: Real-time، Medication Review، Voice/Video، Subscriptionها.
- P3: بهبود UX/گزارشهای تکمیلی.

## حکم

هیچ P0 با TODO/مستندات بسته نشد. پیادهسازی قابلاتکا و تستشده است، اما انتشار بهدلیل Blockerهای خارجی **NOT READY** است.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

Closed independent gaps: D-10/D-14 technical boundaries, approval separation,
scanner result taxonomy, startup diagnostics for unconfigured adapters,
attachment crypto key separation/versioning, structured PHI-free logging,
bounded metric keys, separated readiness axes, OpenAPI 501 surfaces and
machine-readable runtime/independent evidence. Unresolved items remain exactly
the product/legal/financial/vendor/release decisions in the Decision Register.
No unresolved item was deleted or silently marked approved.
