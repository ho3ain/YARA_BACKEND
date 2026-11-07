# Operations Runbook و Observability

## Workers

| Worker                                   | وظیفه                   | Retry / Idempotency                          | Failure                                             |
| ---------------------------------------- | ----------------------- | -------------------------------------------- | --------------------------------------------------- |
| `CaseOutboxService.deliverPending`       | ارسال اعلان in-app      | claim، dedupe، attempt، dead-letter، backoff | Policy قالب مفقود → failed و retry، بدون اعلان جعلی |
| `CaseSlaService.sweep`                   | warning/breach SLA      | dedupe key، pause/resume                     | breach ثبت و event                                  |
| `PharmacistAssignmentService.retryQueue` | صف تخصیص و expire offer | partial unique active offer                  | پرونده در صف میماند                                 |
| `AttachmentScanService.scanPending`      | قرنطینه→اسکن            | lease، max attempts، active job unique       | scan_failed/dead، هرگز Clean                        |
| `CasePaymentService.expirePayments`      | انقضای پرداخت stale     | financial state machine + ledger             | expired، نه موفقیت                                  |

## Metrics پایدار

`operational_metric_counters` با اعداد صحیح و بدون PHI. گروهها: Case، SLA، Payment، Refund، Attachment، Outbox/Notification، API/DB/Worker. `GET /pharmacist-services/admin/metrics` و `metric-keys` گزارش میدهند. `GET /health` صرفاً liveness； `GET /readiness` Policy effective + Gateway/Scanner configured + DB query را جدا بررسی میکند و در محیط فعلی صادقانه `blocked` میدهد.

## Alert / Runbook

آستانهها باید از Policy تاییدشده بیایند؛ مقدار فرضی در کد قرار نگرفت. اقدامها:

1. Outbox failed/dead ↑: بررسی `job-failures`، قالب `notifications`، Provider، سپس replay کنترلشده.
2. Payment reconciliation_required ↑: بررسی Gateway/Sandbox، `FinancialReconciliationRun`، سپس reconcile ادمین؛ هرگز علامتگذاری دستی succeeded.
3. Attachment scan_failed/quarantine ↑: بررسی Scanner/credentials/lease؛ فایلها همچنان غیرقابل دانلود بمانند.
4. SLA breached/unassigned ↑: بررسی eligibility/availability/capacity، سپس تخصیص دستی مجاز.
5. DB transaction failures/pool ↑: بررسی Connection Pool، statement timeout، deadlock و retry.

## Logging و Trace

Structured logs فقط کد خطا/شناسه؛ `X-Request-Id` → `correlation_id` در Audit/Outbox؛ `trace_id` در Outbox. `AllExceptionsFilter` مسیر/کوئری را sanitize میکند. محتوای پیام، سؤال، فایل، توکن و Secret در Log/Metric/Queue نیست.

## Graceful Shutdown / Recovery

Cronها idempotentاند؛ claimها پس از crash قابل بازیابی؛ Lease انقضا دارد؛ Retry محدود و Poison message به dead-letter میرود. Outbox تراکنشی است؛ شکست ارسال، پرونده/پرداخت را از بین نمیبرد.

## وضعیت عملیاتی

وابستگیهای Production: **Blocked**.
همه موارد بالا **VERIFIED LOCALLY** روی PostgreSQL و Jestاند. Metrics/Alerting در محیط Production، Queue monitoring بیرونی، graceful shutdown زیر بار واقعی و Runbook اجراشده در Incident واقعی **NOT VERIFIED** و نیازمند staging است.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

## Runbook 1 — Liveness vs technical health

Use `/admin/health` only for process liveness; use `/admin/technical-health`
for DB/encryption readiness. A live process is not an operational release.
Thresholds, on-call owner and monitoring stack are **awaiting approval (D-12)**.

## Runbook 2 — Dependency health

Use `/admin/dependency-health` for database, gateway, scanner, notification
templates and monitoring stack. `blocked`/`not_authorized` are truthful states;
do not reinterpret them as operational success.

## Runbook 3 — Operational readiness

Use `/admin/operational-readiness`. Every unresolved product/legal/vendor/
release decision remains listed. Do not remove an item without an external
decision. Thresholds and on-call rotation are **awaiting approval**.

## Runbook 4 — Release readiness axes

Use `/admin/release-readiness`. Backend Core and Local Runtime may be verified
locally while Security Review, Full Integration, Staging and Production remain
blocked/not authorized. Production Ready is not claimed.

## Runbook 5 — Capability denials

Use `/admin/capability-denials` to audit D-10/D-14 attempts. Each row contains
capability, actor id, case id, reason code and correlation id only; no PHI,
token, secret or body is stored. Repeated attempts are deduplicated.

## Runbook 6 — Outbox dead letters

Use `/admin/job-failures` for outbox and scan failures. Missing approved
notification templates produce `NOTIFICATION_TEMPLATE_NOT_APPROVED` with a
retryable failed state; never fabricate a delivery or promise immediate response.

## Runbook 7 — Attachment quarantine

A non-clean, unscanned, quarantined or scan-failed file must never be
downloadable. Scanner absence/timeout/invalid/auth/internal failure and stale
leases fail closed. Crypto v2 file/token keys are separated; rotation to v3
requires an explicit re-encryption migration.

## Runbook 8 — Payment gateway startup diagnostics

Use `/admin/gateway-diagnostics`. In production an unconfigured/test adapter or
missing callback verification blocks boot. Do not activate a PSP, credential or
signature without owner approval. No stack/on-call threshold is assumed.

## Runbook 9 — Local PostgreSQL revalidation

Run `npm run test:pharmacist-runtime` against a script-owned local database
only. It checks migrations, FORCED RLS, isolation, concurrency, rollback,
failure injection and additive columns. It is not a staging/production
migration and must not be reported as one.
