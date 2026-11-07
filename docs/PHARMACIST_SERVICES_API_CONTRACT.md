# قرارداد واحد API — APP و PANEL

## وضعیت قرارداد

- OpenAPI: `openapi/openapi-v1.yaml`؛ `npm run openapi:check` سبز، **۳۸۵ مسیر**، ۰ Undocumented، ۰ Method mismatch، ۰ خطای lint.
- `openapi-diff` نسبت به `HEAD@939785d`: **۰ Breaking / ۷۳ Addition**. مسیر `/connections/{id}/extend` نیز مستند شد.
- تمام مسیرها `Bearer JWT` + `RolesGuard` + `PermissionGuard` زنده. خطاها همان `AllExceptionsFilter` استاندارد `{code,message,status,correlation_id,path,timestamp,details?}`.
- Pagination: `page>=1`, `limit 1..100`, خروجی `{items,total}`. عملیات حساس `Idempotency-Key` دارند و علاوه بر middleware، Unique Constraint دیتابیسی دارند.
- Response mapper صریح: هیچ `*_encrypted`, `dedupe_key`, `storage_key`, `sha256` یا payload حساس برنمیگردد.

## گروه Patient — `/service-catalog`, `/service-cases`

Catalog: `service-info`, `service-types`, `topics`, `topics/{id}/subtopics`, `intents`, `forms`, `pricing`, `sla`, `policies`, `{id}`.
Case: `POST /service-cases` (Draft)، `PATCH/{id}`, `GET`, `GET/{id}`, `POST/{id}/submit`, `GET/{id}/timeline`, `POST/{id}/cancel`, `POST/{id}/complete`, `POST/{id}/feedback`, `GET/{id}/assignment`, `GET/{id}/refund-status`.
Conversation: `GET/POST /{id}/messages`, `POST /{id}/follow-ups/replies`.
Attachment: `POST /{id}/attachments`, `GET /{id}/attachments/{itemid}` → signed URL فقط برای فایل Clean، `GET .../{itemid}/content?token=...`.
Consent: `POST /{id}/consents`, `DELETE /{id}/consents/{itemid}`.
Payment: `GET/POST /{id}/payment`, `POST /{id}/payment/verify` با `signature`/`gatewayTimestamp` که سرور verify میکند، نه کلاینت.

## گروه Pharmacist — `/pharmacist-services`

`GET queue/cases/cases/{id}/cases/{id}/messages/cases/{id}/sla/profile`؛ `POST cases/{id}/accept|reject|messages|follow-ups|final-answer|refer`. فقط داروساز تخصیصیافته، واجدشرایط و روی پرونده باز.

## گروه Admin / Ops — `/pharmacist-services/admin`

Catalog/Policy: `service-types`, `topics`, `intents`, `forms`, `pricing`, `sla-policies`, `policies` (GET/POST + PATCH activation).
Provider: `pharmacists`، credentials verify/reject، capabilities، availability.
Operations: `assignment-queue`, `cases`, `cases/{id}/assign|cancel|refunds|reconcile`, `reports/performance`, `reports/financial`, `audit`, `outbox`, `metrics`, `metric-keys`, `health`, `readiness`, `job-failures`, `consents`.
Permissions: `service_case.admin.manage` پیشفرض کلاس، `service_case.catalog.manage`، `service_case.finance.manage`.

## API Coverage Matrix خلاصه

| سطح               | Actor                       | Permission             | Request/Response    | State precondition           | Idempotency   | Audit        | Status                             |
| ----------------- | --------------------------- | ---------------------- | ------------------- | ---------------------------- | ------------- | ------------ | ---------------------------------- |
| Catalog public    | Patient/Pharmacist/Admin    | role                   | DTO/response mapper | Policy effective             | GET           | خیر          | COMPLETE                           |
| Case Draft/Submit | Patient                     | ownership              | CreateCaseDto       | pricing/SLA/safety effective | create/submit | بله          | COMPLETE                           |
| Payment           | Patient/System/Admin        | ownership/finance      | Verify/Refund DTO   | financial state machine      | بله           | Ledger+AUDIT | COMPLETE contract؛ Gateway BLOCKED |
| Conversation      | Patient/assigned Pharmacist | ownership/assignment   | MessageDto          | Writable Case + Clean file   | بله           | بله          | COMPLETE                           |
| Pharmacist ops    | Pharmacist                  | assignment+eligibility | Action DTO          | Offer/State                  | بله           | بله          | COMPLETE                           |
| Admin/Ops         | Admin                       | live permission        | Admin DTO           | RLS admin context            | بله           | بله          | COMPLETE                           |

## APP Workflow Coverage

مشاهده سرویس/Topic/Intent، شروع/ذخیره/ویرایش Draft، Upload، Submit، وضعیت، Assignment، پرداخت، Conversation، پیام، درخواست/پاسخ تکمیلی، پاسخ نهایی، لغو، Refund Status، Feedback، تاریخچه: **پوشش دارد**.

## PANEL Workflow Coverage

Service Type/Topic/Intent/Policy/Pharmacist/Qualification/Pricing/SLA/Case/Assignment/Refund/Consent/Audit/Outbox/Job Failure/گزارش عملیاتی: **پوشش دارد**.

## Frontend Readiness

- **Frontend Development Ready: بله**؛ قرارداد پایدار، ۰ Breaking، schemaها و Error codes مستنداند.
- **Full Integration Ready: خیر**؛ Gateway واقعی، Scanner واقعی و Policy values تاییدشده Blockedاند. تا تامین آنها، Payment/Scan بهصورت امن `Unconfigured`/fail-closed پاسخ میدهند، نه موفقیت جعلی.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

Truthful 501 surfaces were added for Health Record, Medication Review,
Real-time/WebSocket, Voice, Video, Subscription and unsupported service types.
New admin operational endpoints: `technical-health`, `dependency-health`,
`operational-readiness`, `release-readiness`, `gateway-diagnostics` and
`capability-denials`. OpenAPI now has **405 paths**; `openapi:check` reports
0 errors, 0 undocumented paths, 0 method mismatches and 300 warnings
(pre-existing style warnings included). Diff against `HEAD@939785d`:
**0 Breaking / 93 Addition**. No response field was removed.
