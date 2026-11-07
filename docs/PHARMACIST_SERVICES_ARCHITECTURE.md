# YARA — معماری نهایی خدمات داروساز (Final Hardening)

## Baseline و حفظ تغییرات

شروع `main@939785d` با ۴ فایل tracked تغییرکرده و ۶۱ فایل Uncommitted از اسپرینت قبل؛ هیچ Reset/Clean/Commit/Push انجام نشد. PostgreSQL 17.11 واقعی بهصورت محلی بالا آمد و Migrationها روی دیتابیسهای script-owned اجرا شدند.

## Shared Service & Case Management Core

`src/modules/service-case` همچنان مستقل از داروساز است: `ServiceCase` هیچ `pharmacist_id` ندارد و فقط `domain` + `assigned_provider_user_id` اختیاری دارد. Topic/Intent/ServiceType سه مفهوم جدا و نسخهدار باقی ماندند؛ سؤال آزاد حفظ شد. Conversation و Workflow از Case جدا هستند. Core قابلاستفاده برای Medical Services و Yara Support است.

## لایههای جدید Hardening

- **PolicyRegistryService**: تنها مرجع validation/version/effective date/snapshot Policy. مقادیر محصولی/مالی/پزشکی جعل نشد؛ نبود Policy = fail closed.
- **FinancialStateMachine + FinancialLedger + GatewayCallbacks + ReconciliationRuns**: وضعیتهای مالی صریح، Ledger append-only، Callback ledger بر اساس hash، Reconciliation idempotent، Refund کامل/جزئی کنترلشده.
- **AttachmentScanService + Scanner Adapter**: چرخه `uploaded→quarantined→scanning→clean/rejected/scan_failed`؛ Scanner production پیشفرض `Unconfigured` و fail-closed. هیچ فایلی بدون نتیجه Clean واقعی دانلود نمیشود.
- **Consent Integrity**: `case_consent_events` append-only، purpose/scope/text version، Policy snapshot و لغو؛ هیچ API خواندن سوابق سلامت اضافه نشد.
- **Outbox Hardening**: delivery attempts، dead-letter، aggregate_seq، correlation/trace، template version، ترتیب و deduplication.
- **OperationalMetrics + OpsController**: counters پایدار، health/readiness جدا، job-failures، consents، metrics.
- **RLS v2**: policyها علاوه بر owner/patient/assigned، `app.rls_actor_role` + `app.rls_permissions` و `app.rls_service='pharmacist-ops'` را بررسی میکنند؛ `FORCE ROW LEVEL SECURITY` روی ۳۴/۳۴ جدولجدید.

## چرا جدول مکالمه قدیمی بازاستفاده نشد؟

`communication.chat_conversations` ticket-centric است و inbox پشتیبانی بدون فیلتر `type` دارد؛ اضافهکردن پرونده سلامت به آن، داده بیمار را در معرض مسیرهای Support قرار میداد. Audit/Auth/Notification/Encryption/RLS همان زیرساخت YARA است، بدون سیستم موازی.

## Domain Boundaries

| مرز            | مسئول                                                       | وابستگی                   |
| -------------- | ----------------------------------------------------------- | ------------------------- |
| Core           | Case/Conversation/Workflow/Outbox/Payment/Attachment/Policy | به Pharmacist وابسته نیست |
| Pharmacist     | Qualification/Assignment/Workspace/Admin                    | مصرفکننده Core            |
| Support/Doctor | بدون تغییر                                                  | جداول قدیمی               |
| Ops            | Metrics/Readiness/Runbook                                   | Core + PermissionGuard    |

## Migration Strategy

`1799900002000` تاریخچه اولیه حفظ شد؛ `1799900002001` صرفاً additive است: ستونها/جداول جدید، RLS v2، CHECKهای مالی، بدون Drop Table در up. down فقط تغییرات همان Migration را برمیگرداند. اجرای واقعی، rollback، failure injection و re-apply روی PostgreSQL تست شد.

## حکم معماری

`READY FOR SECURITY REVIEW`؛ Production Ready اعلام نمیشود چون Gateway واقعی، Scanner واقعی، Policy values تاییدشده و Observability/Metrics محیط Production حل نشدهاند.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

New boundary services: `CapabilityGuardService`, `HealthRecordBoundaryService`,
`ConsentBoundaryService`, `ApprovalGuardService`, `AttachmentCryptoService`,
`MalwareScannerContractService`, `PaymentGatewayReadinessService`,
`NotificationTemplateResolverService`, `OperationalReadinessService` and
`StructuredLogService`. `PharmacistOpsController` now separates liveness,
technical health, dependency health, operational readiness and release
readiness. D-10/D-14 controllers return stable, audited 501 responses.
