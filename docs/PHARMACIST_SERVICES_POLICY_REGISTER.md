# Policy Register و Decision Snapshot

## معماری

`PolicyRegistryService` تنها مرجع validation، effective date، snapshot و readiness است. `ServicePolicy` نسخهدار با `effective_from`, `validation_status`, `schema_version`, `config_hash` در Snapshot، Audit هنگام upsert. تغییر Policy جدید، Case/Payment قدیمی را تغییر نمیدهد چون Snapshot دقیق هنگام ایجاد ذخیره میشود. نبود/عدم اعتبار/عدم effective بودن Policy = fail closed.

## Inventory

| Key                    | فیلدهای لازم (شکل، نه مقدار)                                                                                   | محل مصرف                  | وضعیت مقدار            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------- |
| safety                 | policy_version، notice_templates، emergency_topic_keys، allowed_referral_domains                               | submit/referral/emergency | تأیید محصول/حقوقی لازم |
| files                  | storage_dir، max_bytes، max_files_per_case، allowed_mime_types، signed_url_ttl_seconds                         | upload/download           | تأیید امنیت لازم       |
| assignment             | timezone، offer_ttl_minutes، وزنها، priority_weights                                                           | ranking/offer             | تأیید محصول لازم       |
| follow_up              | max_followups                                                                                                  | سؤال تکمیلی               | تأیید محصول لازم       |
| consent                | policy_version، max_ttl_minutes، approved_purposes، approved_scopes                                            | grant/revoke              | متن حقوقی لازم         |
| notifications          | template_version، outbox_max_attempts، templates                                                               | outbox worker             | متن/Locale لازم        |
| refund                 | policy_version، allowed_reasons، partial_refund_enabled، automatic_refunds_enabled، refund_approval_permission | refund                    | تصمیم مالی/حقوقی لازم  |
| scanner                | policy_version، max_attempts، lease_seconds، fail_closed=true                                                  | scan worker               | تأیید امنیت لازم       |
| payment_reconciliation | policy_version، interval_minutes، max_attempts، stale_after_minutes                                            | expiry/reconcile          | تصمیم مالی لازم        |

هیچ عدد/متن/قانون محصولی در Migration یا کد Production seed نشد. مقادیر موجود صرفاً Test Fixtureاند و بهعنوان تصمیم قطعی ثبت نشدهاند.

## Validation

`validate(key, config)` شکل و سازگاری داخلی را بررسی میکند؛ خطاها `BadRequestException` استاندارد. `active()` فقط نسخه active + validated + effective را برمیگرداند. `snapshot()` نسخهها و config hash را در Case/Payment/Refund/Consent ذخیره میکند. `readiness()` کمبود/invalid/effective نبودن را گزارش میدهد.

## Decision Register

تصمیمات حلنشده در `PHARMACIST_SERVICES_DECISION_REGISTER.md` با ID، گزینهها، پیشنهاد مهندسی، safe default و مالک تصمیم ثبت شدهاند. تا تأیید رسمی، رفتار امن «عدم انجام عملیات مالی/پزشکی خودکار و fail closed» است.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

Product and legal approval are now separate persisted states:
`awaiting_product_approval`, `engineering_validated`, `product_approved`,
`rejected`; and `awaiting_legal_approval`, `engineering_validated`,
`legal_approved`, `rejected`. `ApprovalGuardService` fails closed in production
when product/legal approval is missing. Policy validation remains shape-only;
no SLA value, price, consent purpose, notification template or safety text was
invented. Snapshots include version, effective date and config hash for
historical reproducibility.
