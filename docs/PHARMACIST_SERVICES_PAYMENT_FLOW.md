# جریان مالی، Ledger و Reconciliation

## اصول

مبالغ `bigint` در کوچکترین واحد پولی؛ Currency صریح؛ بدون Floating Point. Price Snapshot هنگام Draft و Policy Snapshot هنگام Payment ذخیره میشود. Commission/Provider Share در Snapshot و Payment و Ledger قابل تطبیقاند. تغییر تعرفه جدید، سفارش قدیمی را تغییر نمیدهد.

## وضعیتها

`initiated`, `pending`, `succeeded`, `failed`, `expired`, `partially_refunded`, `refunded`, `reconciliation_required`. منبع واحد `FINANCIAL_TRANSITIONS`؛ انتقال نامعتبر `ConflictException`. بازگشت از refunded/expired/failed مجاز نیست. Refund جزئی فقط وقتی Policy مصوب `partial_refund_enabled=true` و دلیل/permission تاییدشده باشد.

## End-to-End

1. Draft با Price Snapshot و Policy Snapshot.
2. `POST /payment` → `initiated`، Payment Reference، Merchant Reference، `reconciliation_due_at`، Ledger `payment.initiated`.
3. Callback/Return تنها reference/authority/signature/timestamp میدهد. `verifyCallback` سرور امضا را بررسی میکند؛ `status` کلاینت بیتأثیر است.
4. `GatewayCallback` فقط hash ذخیره میکند: `payload_hash`, `signature_hash`, `idempotency_key`. Callback تکراری replay؛ Callback متناقض `CALLBACK_CONFLICT`.
5. `gateway.verify` سمت سرور مبلغ/ارز/مرجع را تطبیق میدهد. Timeout → `reconciliation_required`، نه موفقیت.
6. موفقیت → `succeeded`، Ledger، Workflow Case به `submitted`/`awaiting_assignment`، Audit/Outbox.
7. Reconciliation ادمین `FinancialReconciliationRun` idempotent میسازد و دوباره سرور verify میکند.
8. Expiry worker پرداختهای stale را `expired` میکند.
9. Refund ادمین: بررسی Policy رسمی، دلیل مجاز، permission، عدم خودکار بودن، مبلغ باقیمانده، Ledger و Gateway refund. نتیجه pending/failed هرگز موفقیت محسوب نمیشود.

## Ledger و جلوگیری از دوباربرداشت/بازپرداخت

`financial_events` append-only با `dedupe_key` و `event_seq`. `gateway_callbacks` دارای unique payload/idempotency. `payments` یک ردیف بهازای Case؛ `refunds` یک ردیف بهازای Idempotency Key. Runtime PostgreSQL چهار سناریوی duplicate payment/refund/message/outbox را با `23505` تست کرد.

## Commission / Provider Share / Settlement

`commission_minor`, `provider_share_minor`, `refunded_minor` اعداد صحیح و قابل تطبیقاند. تسویه واقعی Provider **Not Implemented** و نیازمند تصمیم مالی/حقوقی + Gateway است.

## External Dependencies

درگاه واقعی، Credentials، Sandbox، امضای رسمی Callback و قوانین Refund تجاری تأیید نشدهاند. Adapter Production همان `UnconfiguredPaymentGateway` باقی ماند؛ TestGateway فقط test double است. بنابراین Payment از نظر قرارداد/منطق **COMPLETE / VERIFIED LOCALLY** ولی از نظر عملیاتی **BLOCKED BY EXTERNAL DEPENDENCY + BLOCKED BY PRODUCT DECISION** است.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

`PaymentGatewayReadinessService` adds vendor-independent startup diagnostics.
In production, an `unconfigured`/`test-gateway` adapter or missing signed
callback verification blocks boot. No PSP, credential, signature algorithm,
settlement model, refund policy or price was selected. Callback contract keys
are documented without values. Financial state machine, ledger, callback
replay/conflict, reconciliation and refund idempotency remain covered by
executable tests; `PROVIDER_ACCEPTED` is still not `DELIVERED`.
