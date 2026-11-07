# امنیت پیوست و Malware Scanning

## چرخه عمر

`uploaded → quarantined → scanning → clean | rejected | scan_failed → quarantined/scanning`. منبع واحد `AttachmentScanService` و `attachment_scan_events` append-only. انتقال نامعتبر `ConflictException`. فایل تازه بلافاصله قابل دانلود نیست؛ تنها `scan_state='clean'` اجازه signed URL/download میدهد.

## Upload و Validation

- Authentication + `CaseAccessPolicyService` + Case Scope.
- MIME واقعی از File Signature: PNG/JPEG/WebP/PDF؛ تطابق declared MIME؛ رد Extension جعلی.
- رد فایل خالی، oversize، تعداد بیش از Policy، نام دارای separator، Path Traversal، PDF بدون trailer، محتوای فعال `<script`/`/JavaScript`/`/OpenAction`/PHP.
- آرشیو/Zip Bomb: تنها انواع امضاشده مجازند؛ فرمت فشرده در allowlist نیست و بهعنوان `FILE_SIGNATURE_REJECTED` رد میشود. Nested archive مسیر ورود ندارد.
- اندازه/تعداد/نوع/TTL/Storage dir همگی از `ServicePolicy('files'/'scanner')` نسخهدار خوانده میشوند؛ مقدار محصولی در کد Hardcode نشد.

## Encryption و Storage

AES-GCM موجود YARA، فایل خصوصی با `mode 0600`، نام سرورساخته ۳۲-hex، بدون Public URL، کلید از `MEDICAL_DATA_KEY`. HMAC-SHA256 با `timingSafeEqual` برای token کوتاهعمر مقید به user/case/attachment؛Download مجدداً Authorization و Clean بودن را چک میکند؛ `no-store`/`nosniff`. Audit دسترسی و تغییر وضعیت بدون PHI.

## Scanner

`MALWARE_SCANNER` interface پایدار؛ production default `UnconfiguredMalwareScanner` fail-closed. Missing scanner/timeout/invalid result → `scan_failed`، retry با lease و max attempts از Policy، Dead-letter بعد از اتمام attempts. `CleanTestScanner` فقط در تستداخلی استفاده شد. **هیچ نتیجه Clean جعلی در Production وجود ندارد**. Worker idempotent و دارای partial unique active job است.

## تستها

`file-signature.spec.ts`, `attachment-scan.spec.ts`, integration E2E، PostgreSQL runtime. شواهد: فایل quarantined قابل دانلود نیست؛ scanner unconfigured منجر به `scan_failed` و `SCANNER_UNAVAILABLE` میشود؛ signed URL فقط پس از Clean تستdouble در تست صادر شد.

## Blocker

Scanner واقعی (ClamAV/ICAP/Cloud AV) + Credentials + قرنطینه عملیاتی + Policy `quarantine_on_failure` باید تامین و در staging تست شود. تا آن زمان Attachment Security از نظر قرارداد/چرخه **COMPLETE / VERIFIED LOCALLY** و از نظر Malware Scanning عملیاتی **NOT IMPLEMENTED / BLOCKED BY EXTERNAL DEPENDENCY**.

## Independent Finalization Addendum (2026-11-06)

Status: **NOT READY**. This addendum records engineering-only, decision-independent
work. It does not select a gateway, scanner, monitoring stack, template, price,
SLA value, refund policy, consent wording, referral text, settlement model or
release authorization. No commit, push, merge, deploy, staging/production
migration or production secret was used. The safest local pre-decision state is
preserved in the working tree; final verdict remains **NOT READY**.

`AttachmentCryptoService` derives independent HKDF subkeys from the existing
`MEDICAL_DATA_KEY`: one for AES-256-GCM file encryption and one for signed-URL
HMAC. New uploads/tokens use version `v2`; legacy v1 ciphertext/tokens remain
readable for backward compatibility but are never minted for new uploads.
Clean-only download remains enforced. `MalwareScannerContractService`
normalizes clean/infected/unsupported/timeout/unavailable/invalid_response/
authentication_failure/internal_error; malformed, clean-without-digest and all
non-clean results fail closed. No scanner vendor was selected.
