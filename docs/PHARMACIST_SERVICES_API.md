# اشارهگر قرارداد API

این فایل برای جلوگیری از نسخههای متناقض، صرفاً اشارهگر است. **مرجع واحد و بهروز قرارداد APP/PANEL**: `PHARMACIST_SERVICES_API_CONTRACT.md`.

خلاصه: ۶۵ مسیر Sprint قبل + ۸ مسیر Hardening = ۷۳ مسیر جدید نسبت به HEAD؛ `openapi/openapi-v1.yaml` با ۳۸۵ مسیر، ۰ Undocumented و ۰ Method mismatch. `openapi-diff` نسبت به HEAD: ۰ Breaking / ۷۳ Addition.

وضعیت: Frontend Development Ready بله؛ Full Integration Ready خیر تا تامین Gateway و Policy values. هیچ Endpoint ناقص یا Mock بهعنوان کامل اعلام نشده است. Dependencies حلنشده = Blocked.

## Independent Finalization Addendum (2026-11-06)

Pointer updated: canonical API_CONTRACT, OPERATIONS_RUNBOOK,
DECISION_REGISTER and RELEASE_READINESS documents now carry the independent
finalization addendum. Final verdict: **NOT READY**. No owner decision was invented.

## Consultation Commerce API Addendum (2026-11-07)

22 additive paths under `/consultation-commerce`, `/consultation-commerce/admin`
and `/consultation-commerce/provider` were added (427 total). All carry
JWT/Permission/Role guards, canonical error responses and `Idempotency-Key` on
mutations. Dangerous policy changes require reconfirmation. The previous
`/subscriptions` 501 boundary routes and their 13 regression tests are
preserved; Pro functionality is exposed through the new admin namespace.
0 Breaking changes against `HEAD@939785d`.

## Final API freeze (2026-11-07)

428 paths total. The four legacy subscription 501 routes are now real endpoints
(200 responses) behind the single converged gateway; a new
`POST /consultation-commerce/admin/pricing/sync` mirrors the canonical pricing
policy into the versioned catalog. 0 Breaking vs `HEAD@939785d`. Contract is
frozen for APP/PANEL development; no frontend code was changed in this task.
