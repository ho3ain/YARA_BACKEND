# OPS-014 — IMPLEMENTATION REPORT (Phase 1 · Verification workflow for professionals)

## 1. Exact objective
The pharmacy/doctor verification lifecycle (pending/approved/rejected) with a real admin queue: `GET /admin/verifications`, `POST /admin/verifications/{entity_type}/{entity_id}/{approve,reject}`, partial pending indexes, `org.verify` permission, no self-approval, audited decisions, owner/doctor notifications (roadmap OPS-014). The "(only if in V1)" condition is RESOLVED: the roadmap's V1 decision list explicitly includes OPS-010…016 — no new product decision was needed.

## 2. Baseline
git `0fa7425` (OPS-013) clean · tsc 21 · jest 114 suites (100/14) / 774 tests (694/80) · openapi EXIT=0 (Code 233/Spec 234) · migrations 19/19 · OPS-010…013 e2e PASS.

## 3. Evidence inspected
OPS-013's verification columns (doctors: status/verified_at/by; pharmacies: verified_at/by); the roadmap's state vocabulary (pending/approved/rejected) and the partial-index pattern (`refill_requests` partial unique); `owner_pharmacist_id` → `pharmacist_id` chain requiring a join to reach the owning USER (for self-approval ban + notification); spec §8.1 (the "verification pending" dashboard alert reads real rows).

## 4. Current implementation (after this step)
- Lifecycle completed on BOTH kinds: `verification_status` now `PENDING|APPROVED|REJECTED` (CHECK-constrained, NOT NULL, DEFAULT 'PENDING'); existing NULL rows backfilled to PENDING (their truthful meaning); `verified_note` added to both (required on reject). Partial indexes `WHERE verification_status='PENDING'` on both tables (the queue scan).
- `AdminVerificationService`: the ONLY transition is PENDING→APPROVED|REJECTED (re-decide → 409, decisions final); self-approval denied with stable `SELF_APPROVAL_FORBIDDEN` (owning user resolved through the pharmacist chain for pharmacies, batched query); reject without note → 400; every decision audits `org.verify.approve|reject` (entity_type, decision, note, decided_by, decided_at) and notifies the owner/doctor in-app.
- `admin/verifications` (`org.verify` permission, seeded to admin): queue `GET ?status=` (default PENDING — the dashboard alert's real source), approve/reject. Unknown entity type → 400.
- `DoctorProfileService.createProfile` stamps `PENDING` — a new professional identity enters the queue by default (OPS-013's e2e updated accordingly: NULL→PENDING, with justification; the assertion was strengthened, not weakened).

## 5. Gap analysis (before → after)
The dashboard alert was fakeable (no state, no queue). After: the alert counts real rows; decisions are final and audited; the owner is told; nobody grades their own homework.

## 6. Implementation notes
`VerificationQueueRow` exported (nest build declaration-emit caught a non-exported interface in controller return types — fixed). KYC/legal coupling risk (roadmap) not triggered: the workflow stays an internal professional-credential review with a free-text note, no legal document intake claimed.

## 7. Files changed
NEW: `src/migrations/1790000000004-VerificationWorkflow.ts` · `src/modules/admin-verification/**` (module, controller, service, DTOs, spec) · `scripts/ops-014-e2e.mjs` · MODIFIED: `doctor.entity.ts` (+verified_note; status typed non-null) · `pharmacy.entity.ts` (+verification_status/verified_at/verified_by/verified_note) · `doctorProfile.service.ts` (PENDING stamp) · `app.module.ts` · `openapi/openapi-v1.yaml` (3 paths) · `scripts/ops-013-e2e.mjs` (NULL→PENDING assertion update).

## 8. Database changes
Backfill NULL→'PENDING' + NOT NULL + DEFAULT + CHECK on both kinds; `verified_note` columns; two partial indexes; permission seed `org.verify`→admin. Non-destructive (the backfill only makes explicit what the rows already meant). 20/20 migrations on empty DB. Down restores the pre-step shape (doctors' status returns nullable).

## 9. API changes
3 new operations documented. openapi:check EXIT=0 (Code 236/Spec 237).

## 10. Authorization changes
Queue + decisions behind `org.verify` (admin-seeded); self-approval structurally impossible (stable code, unit-proven); doctors cannot reach the decision surface at all (permission gate — e2e-proven fail-closed); decisions carry the acting admin's id in both DB stamps and audit.

## 11. Audit changes
`org.verify.approve` / `org.verify.reject` — one row per decision with decided_by/decided_at/note; the roadmap's `doctor.verify` name is realized as the entity-neutral org.verify.* pair (documented mapping, no duplicate event vocabulary).

## 12. Tests
Unit: adminVerification.service.spec (6 — approve stamps+audits+notifies, reject-reason-mandatory, SELF_APPROVAL_FORBIDDEN, finality 409, pharmacy owner chain + reject audit, 404). **6/6 pass.**

## 13. Exact gate results (after)
tsc **21** (identical) · jest **115 suites (101/14) / 780 tests (700/80)** — +1 suite, +6 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** · migration:run on empty DB **EXIT=0 (20/20)** · build **EXIT=0** · `scripts/ops-014-e2e.mjs` **PASS (17/17 steps)** · cross-step: OPS-010/011/012/013 e2e all **PASS** on this build.

## 14. Security verification
No self-approval (permission gate + service ban, both proven); decisions immutable once made; rejection requires accountability (note + actor); queue exposes only queue-shaped fields (no clinical data, no user contact data).

## 15. Regression result
tsc 21=21 · failing suites 14=14 · failing tests 80=80 · openapi green · OPS-001 baseline intact · OPS-010…013 e2e green on this build.

## 16. Commit
`feat(ops): OPS-014 — verification workflow: PENDING/APPROVED/REJECTED lifecycle on pharmacies+doctors (CHECK+NOT NULL+partial pending indexes), admin queue with org.verify, self-approval impossible, audited org.verify.approve/reject, owner notifications; 6 unit tests + 17-step real-server e2e PASS`

## 17. Remaining risks
Approval does not yet gate any capability (a verified professional gains nothing extra until the roadmap step that consumes verification — e.g. OPS-034 surfaces — lands); note text is free-form (no structured rejection taxonomy — none specified, none invented).

## 18. Why the next step was started
OPS-015 (minimum-necessary health access policy) depends on OPS-011/012 + OPS-004(#4,#5) — complete and green → started per authorization.
