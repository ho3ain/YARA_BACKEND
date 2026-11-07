# امنیت و حریم خصوصی — Final Hardening

## حکم

وضعیت وابستگیهای عملیاتی: **Blocked** تا تامین Gateway/Scanner/Policy رسمی.
`READY FOR SECURITY REVIEW`؛ هیچ ادعای «امنیت کامل» یا Production Ready مطرح نمیشود. Gateway و Scanner واقعی و Policy values محصولی همچنان Blockerاند.

## Threat Model و کنترلها

| تهدید                               | کنترل                                                                                   | شاهد                           |
| ----------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------ |
| IDOR/BOLA                           | AccessPolicy + RLS v2 + فیلتر مالک                                                      | PostgreSQL runtime + Jest      |
| Cross-patient/pharmacist            | owner/patient/assigned + provider scope                                                 | runtime: ۱/۰ ردیف              |
| Admin بیاجازه                       | PermissionGuard + `app.rls_permissions` در RLS                                          | runtime: با/بدون permission    |
| Worker/Context Leak                 | `app.rls_service` نامدار + `set_config(...,true)`                                       | runtime cleanup/savepoint/pool |
| Payment جعلی                        | verifyCallback + server verify + amount/currency/reference match + callback ledger      | payment-security tests         |
| Double Charge/Refund                | unique constraints + state machine + ledger                                             | runtime 23505 + tests          |
| Attachment آلوده                    | Quarantine تا Clean واقعی؛ Scanner unconfigured fail-closed                             | attachment-scan tests          |
| MIME spoof/Traversal/Active content | File signature، storage key سرورساخته، PDF trailer، HMAC token                          | file-signature tests           |
| نشت سلامت                           | AES-GCM، Audit/Outbox/Log/Metrics فقط metadata، Response mapper صریح                    | integration/security tests     |
| Mass Assignment                     | ValidationPipe whitelist + DTO validation                                               | security-hardening tests       |
| SQL Injection                       | پارامتربندی شده؛ عدم `${}` در SQL                                                       | static + runtime               |
| XSS/SSRF/CSRF                       | API محتوا را HTML رندر نمیکند؛ URL ورودی کاربر وجود ندارد؛ Bearer JWT CSRF-bearing نیست | static/doc                     |
| Secret leakage                      | عدم token/secret/console.log در سورسجدید                                                | static tests                   |
| Rate Limit                          | ThrottlerGuard سراسری                                                                   | app.module static              |
| Error Handling                      | AllExceptionsFilter با path sanitization                                                | static                         |

## Authorization Matrix

ماتریس ماشینی در `src/modules/service-case/services/authorization-matrix.ts` و تست `security-hardening.spec.ts`. نقشها: Patient، Pharmacist، Admin، Support، Worker، System. Support هیچ دسترسی به Case سلامت ندارد. Worker فقط با context نامدار. Admin فقط با permission زنده. Pharmacist فقط روی Case تخصیصیافته و باز.

## Consent و Health Data

`CaseConsent` case-scoped، versioned، قابل لغو، دارای history append-only و Policy snapshot است. Consent شروع مشاوره با مجوز مشاهده سوابق سلامت یکی نیست. در Sprint حاضر **هیچ API خواندن Health Record برای داروساز اضافه نشد**؛ بنابراین Consent لغوشده مسیر ضمنی ندارد.

## Attachment Security

وضعیتها: uploaded، quarantined، scanning، clean، rejected، scan_failed. فایل تازه بلافاصله قابل دانلود نیست. Scanner production `UnconfiguredMalwareScanner` است؛ timeout/عدم دسترسی/نتیجه نامعتبر = `scan_failed` و retry کنترلشده، نه Clean. Test double فقط در تستداخلی استفاده شد و در Production ثبت نشده. HMAC کوتاهعمر + AES-GCM + Audit + no-store/nosniff.

## باقیماندهها

Gateway/Sandbox، Scanner واقعی، Policy text/values، Observability Production، staging/production verification، Settlement. هیچ P0 صرفاً با مستندات بسته نشد.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

D-10 is now technically enforceable, not merely documented: no Health Record
entity, repository, table, API read path, permission, worker path, payment path
or conversation path was added. Explicit health-record routes, consent
purposes/scopes and outbox event patterns are denied by server-side guards,
audited in `capability_denials` and counted with a bounded-cardinality metric.
D-14 capabilities are default-deny with no hidden feature flag. `safeMetadata`
redacts PHI/token/secret/body-like fields and long/JWT-like values from logs,
audit metadata, metrics keys and error categories. Status remains
**READY FOR SECURITY REVIEW**; this is not an unqualified security claim and
not Production Ready.
