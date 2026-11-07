# State Machineها و Workflow نهایی

منبع واحد Case: `CASE_TRANSITIONS` و `CaseWorkflowService`. منبع واحد مالی: `FINANCIAL_TRANSITIONS`. منبع واحد اسکن فایل: `AttachmentScanService`. منبع واحد Offer: وضعیتهای `AssignmentOffer` و قفل/partial unique index. منبع واحد Outbox: dedupe + attempts + dead-letter.

قواعد مشترک: انتقال فقط از سرویس معتبر، actor مجاز، precondition، قفل/version، Audit همانتراکنش، Timeline/Event و Outbox؛ retry بیدرنگ و بدون اثر دوباره. وضعیتهای ترمینال Case: cancelled/refunded/completed. وضعیت ترمینال مالی refunded/expired/failed. فایل فقط در `clean` قابل دانلود است. تغییر Policy جدید، Snapshot پروندههای قدیمی را تغییر نمیدهد.

جزئیات مالی در `PHARMACIST_SERVICES_PAYMENT_FLOW.md` و چرخه فایل در `PHARMACIST_SERVICES_ATTACHMENT_SECURITY.md`. تستها: workflow، payment-security، financial-hardening، attachment-scan، outbox و PostgreSQL runtime.

## Independent Finalization Addendum (2026-11-06)

Pointer updated: canonical API_CONTRACT, OPERATIONS_RUNBOOK,
DECISION_REGISTER and RELEASE_READINESS documents now carry the independent
finalization addendum. Final verdict: **NOT READY**. No owner decision was invented.
