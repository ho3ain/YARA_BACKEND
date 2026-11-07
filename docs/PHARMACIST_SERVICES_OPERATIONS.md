# اشارهگر عملیات

مرجع واحد عملیات، Runbook و Alertها: `PHARMACIST_SERVICES_OPERATIONS_RUNBOOK.md`.

خلاصه: Outbox، SLA، Assignment retry، Attachment scan worker و Payment expiry همگی idempotent و قابل retry هستند. Metrics پایدار و Health/Readiness جدا پیاده شد. production Gateway/Scanner و Policy values تاییدشده همچنان Blockedاند؛ بنابراین readiness واقعی `blocked` گزارش میشود. هیچ Mock عملیاتی Production وجود ندارد.

## Independent Finalization Addendum (2026-11-06)

Pointer updated: canonical API_CONTRACT, OPERATIONS_RUNBOOK,
DECISION_REGISTER and RELEASE_READINESS documents now carry the independent
finalization addendum. Final verdict: **NOT READY**. No owner decision was invented.
