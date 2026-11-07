# پایگاه داده و RLS — گزارش Runtime واقعی

## محیط

PostgreSQL **17.11 (Debian 17.11-0+deb13u1)** روی `127.0.0.1:5432`، دیتابیسهای موقتی `yara_pharm_runtime_*`. اسکریپت `npm run test:pharmacist-runtime` و evidence در `qa/pharmacist-services-runtime-evidence.json`.

## Migrationها

- `1799900002000-PharmacistServicesSprint1.ts`: ۲ schema و جداول پایه؛ history بازنویسی نشد.
- `1799900002001-PharmacistServicesHardening.ts`: additive؛ Policy effective date/snapshot، Ledger/Callback/Reconciliation، Scan lifecycle/events/jobs، Consent events، Outbox attempts، Metrics، RLS v2.

نتایج اجرا: **۷۱ Migration**، ordered، idempotent rerun، rollback hardening، re-apply، legacy-data preservation و failure-injection همگی Pass. در تزریق خطا با جدول متعارض `service_case.financial_events`، Migration fail شد، هیچ ردیف `typeorm_migrations` ثبت نشد و هیچ جدول نیمهکاره باقی نماند؛ پس از حذف تعارض، اجرای مجدد موفق شد.

## Schema

| مورد                                         | تعداد واقعی |
| -------------------------------------------- | ----------: |
| جداول `service_case` + `pharmacist_services` |          ۳۴ |
| Foreign Keys                                 |          ۷۷ |
| Check Constraints                            |          ۴۲ |
| Unique/Primary Constraints                   |          ۵۹ |
| Indexes                                      |          ۹۹ |
| جداول با FORCE RLS                           |       ۳۴/۳۴ |
| ستونهای Defaultدار                           |         ۱۵۰ |
| ستونهای Nullable                             |         ۱۳۷ |

## Integrity و Concurrency

- Unique: case_number، create_dedupe، payment_reference، callback payload/idempotency، refunds.idempotency، ledger.dedupe، outbox.dedupe، message seq/dedupe، attachment storage/dedupe، active assignment offer، active scan job.
- CHECK: Case/Financial/Refund/Scan/Outbox/Job statuses، مبلغ مثبت، `amount = commission + provider_share`، `refunded_minor <= amount_minor`، SLA مثبت، consent expiry.
- تست واقعی: Duplicate Payment/Refund/Message/Outbox → `23505`؛ دو Claim همزمان Offer → دقیقاً ۱ برنده؛ stale Case version update → ۰ اثر؛ rollback تراکنش بدون ردیف نیمهکاره.

## RLS Runtime

نقش `yara_pharm_runtime_role` با `NOBYPASSRLS` و بدون `rolsuper` ساخته و grant شد. Superuser بودن `postgres` و bypass ذاتی آن مستند شد؛ تستها با نقش غیر superuser اجرا شدند.

- Patient A فقط Case A؛ Patient B فقط Case B؛ خواندن مستقیم child table و JOIN نیز ایزوله شد.
- Pharmacist تخصیصیافته فقط Case خود؛ Pharmacist دیگر ۰ ردیف.
- Admin با `service_case.admin.manage` هر دو Case؛ بدون permission هیچ ردیف.
- Worker با `app.rls_service='pharmacist-ops'` کنترلشده؛ بدون Authentication هیچ ردیف.
- Provider profile فقط برای مالک آن Pharmacist قابل مشاهده است.
- `set_config(..., true)` transaction-local است: پس از COMMIT/ROLLBACK پاک شد؛ SAVEPOINT rollback context بیرونی را بازگرداند؛ دو Connection همزمان با actorهای متفاوت نشت نداشتند.
- `FORCE ROW LEVEL SECURITY` روی تمام ۳۴ جدول تأیید شد.

## موارد تأییدنشده

اجرا روی staging/production، Connection Pool واقعی اپلیکیشن در مقیاس بالا، و Performance تحت بار Production انجام نشد. Migration/deploy روی داده واقعی ممنوع و انجام نشد.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

Migration `1799900002002-PharmacistIndependentHardening.ts` is additive only:
`approval_status` for product/legal separation, `event_seq` for deterministic
event ordering, outbox lease columns, `crypto_version` for attachments and the
`capability_denials` table with FORCED RLS and a policy. Runtime evidence was
regenerated against local PostgreSQL 17.11: **72 migrations, 35 tables,
35/35 FORCED RLS, 78 FKs, 52 CHECK constraints, 61 unique/primary constraints,
109 indexes**. Fresh, legacy, idempotent, rollback, failure-injection,
RLS, concurrency and savepoint checks passed. This is local runtime evidence,
not a Mock and not a staging/production migration.
