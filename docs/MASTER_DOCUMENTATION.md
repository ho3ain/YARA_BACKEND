# YARA Backend — Master Documentation

_This is the single living documentation file for `YARA_BACKEND`. On
2026-11-04 the accumulated historical reports (116 working documents:
mission closures, OPS/release/security reports, audit write-ups) were
consolidated into this file and removed from the tree. Their full text
remains available in git history (commit `296015b` and earlier); the
archive digest in §7 lists every consolidated document with its original
title so nothing becomes untraceable._

- **Machine API contract:** `openapi/openapi-v1.yaml` (checked by `npm run openapi:check`, 305/305)
- **Operation inventory:** `docs/audit/care-circle-operation-inventory.csv` (374 PASS / 0 OPEN)
- **Route inventory:** `docs/audit/CARE-CIRCLE-ROUTE-INVENTORY.csv`
- **Reconciliation (Q15):** `docs/audit/relationship-reconciliation-report.sql`
- **Evidence logs:** `docs/audit/evidence/` (phase-A closure + phase-2 final runs)

---

## 1. Current status

**Production readiness: `READY FOR SECURITY REVIEW`** (Phase-2 gate rules,
Q22). Not staging, not production: staging verification and infrastructure
sign-off (Q21) plus the externally blocked decisions (guardian Q11, consent
legal text Q12, retention durations Q13, third-party export Q20, Follow-up
semantics Q10, admin break-glass) are outstanding. Full detail: §6.

## 2. Architecture (frozen model)

- **Connection is the only relationship source of truth.** `PatientCaregiver`
  is a legacy compatibility projection and never grants access.
- The **actor** always comes from the verified server identity (JWT); the
  **subject** is resolved server-side — clients never assert a patient id
  that the server has not resolved and authorized.
- Authorization is granular and per-domain: a live Connection + a current,
  granted, policy-versioned relationship consent + the exact domain
  permission (e.g. `LOG_MOOD` is independent from `LOG_SYMPTOMS`, Q18).
- CareTask is a standalone domain (caregiver MVP), distinct from Reminder
  Occurrence. Audit rows are written in the same transaction as the change
  they describe. There is no parallel authorization system.

## 3. Data protection (RLS)

- PostgreSQL row-level security is enabled **and forced** on all patient-data
  tables; the runtime role (`yara_runtime`) is NOSUPERUSER, NOBYPASSRLS and
  owns nothing. Migration role and runtime role are separate.
- Access requires a transaction-local actor context; with no actor, every
  protected table returns zero rows.
- Background work uses **named, purpose-specific, least-privilege service
  contexts** only (migration `1799800000000`): `medication-worker`,
  `support-customer`, `content-targeting` (medication + symptom/activity/
  routine domains only), `report-aggregation`, `catalog-maintenance`
  (catalog only — no patient rows), and `measurement-alert` (SELECT-only on
  measurement records/components). The retired `admin-health` context
  matches no policy (DR-10). Service contexts can never write patient rows.
- `prescriptions` remains outside the Phase-2 RLS migration and fail-closed
  (DR-13), pending its own risk-ordered rollout.

## 4. Security decisions in force

- **DR-13/Q1:** fail-closed everywhere; no role-only access to patient data
  for Doctor/Pharmacist/Support/Admin.
- **DR-10/Q2:** admin roles have no ordinary identifiable health-data access
  (API + RLS); the admin user-detail health sections return
  `WITHHELD_ADMIN_POLICY`. Break-glass is out of scope and disabled.
- **DR-11/Q3:** jobs run under their own named identity, never impersonate a
  patient, and re-check authorization at execution; duplicate ACTIVE
  relationships block access (Q15) until reconciled.
- **Q19:** notifications are YARA-owned (records/preferences/scheduling/
  inbox/outbox/retry/dedup/status/correlation); providers are delivery
  channels only — `PROVIDER_ACCEPTED ≠ DELIVERED`.
- **Disabled until an external decision says otherwise:** medication-history
  transfer (Q17), Follow-up (Q10), third-party export (Q20), guardian/legal
  representative access (Q11), admin break-glass.

## 5. Operations

- Migrations are forward-only; `down` (where offered) is schema-only and the
  revert order is proven end-to-end (newest-first) by
  `test/migration-revert-chain.e2e-spec.ts`.
- Idempotency keys carry no PHI and expire after 90 days by default
  (`IDEMPOTENCY_RETENTION_DAYS`, Q14) via `IdempotencyRetentionService`.
- Quality gates: `npx tsc --noEmit`, `npm run build`, unit shards,
  file-by-file e2e, restricted-role RLS e2e, empty-DB migration gates,
  `npm run openapi:check`, `npm audit` (0 critical / 0 high).

## 6. Phase-2 final verification report (incorporated verbatim)

# YARA_BACKEND — Phase 2 Final Verification Report

_Date: 2026-11-04 · Repo: `YARA_BACKEND` (branch `main`, HEAD `f3ded39`, uncommitted working tree — no commit/push/deploy performed) · Scope: backend only; APP / PANEL / WEBSITE and real provider configuration untouched._

## A. Executive summary

Phase 2 executed the official Decision Register (DR-13 / DR-10 / DR-11 and Q1–Q22) against the Care Circle backend: fail-closed patient-data authorization, row-level security under the real unprivileged runtime role, least-privilege named system contexts for background work, offline-replay reauthorization, audit/outbox/notification truth, and full gate re-verification.

All engineering decisions that were decidable inside the backend are implemented and verified with executable evidence (HTTP/JWT/PostgreSQL under `yara_runtime`, NOSUPERUSER/NOBYPASSRLS). Items that require external product/legal/infrastructure decisions remain explicitly blocked and are **not** fabricated as done.

**Production readiness verdict: `READY FOR SECURITY REVIEW`** (see §J). This is not a staging or production approval: Q21 (full staging verification + infrastructure sign-off) is outstanding and several legal/product decisions (Q11, Q12 text, Q13 durations, Q20) are externally blocked.

## B. Decision compliance matrix

| ID | Decision (short) | Status | Evidence |
|---|---|---|---|
| DR-13 / Q1 | Fail-closed access: patient self; caregiver only via live Connection + current consent + exact permission; no role-only access for Doctor/Pharmacist/Support/Admin; named purpose-specific system contexts only | IMPLEMENTED_AND_VERIFIED | Migrations 1799600000000/1799700000000/1799800000000; restricted suites 25/25 (§E); `AuthorizationPolicyService`, `PatientAccessService` |
| DR-10 / Q2 | Admin/SuperAdmin: no ordinary access to identifiable health data (API/dashboard/RLS bypass); break-glass out of scope & disabled | IMPLEMENTED_AND_VERIFIED | `AdminUserDetailService.getUserHealth` returns `WITHHELD_ADMIN_POLICY` sections without reading clinical rows; unit spec 6/6; `admin-health` RLS context retired in migration 1799800000000 and proven to match no policy (phase-2 restricted test) |
| DR-11 / Q3 | Background jobs: named, purpose-specific, least-privilege identity; no patient impersonation; authorization re-checked at execution | IMPLEMENTED_AND_VERIFIED | New `measurement-alert` context (SELECT-only on `measurement.records`/`record_components`); `MeasurementAlertService.analyzeRecord` uses `withService('measurement-alert', …)` instead of an actor context; per-domain context narrowing in 1799800000000; restricted tests prove cross-domain reads return 0 and service-context INSERT changes nothing |
| Q4 | Pharmacy dashboard: current contract is normative; obsolete `customers`/`inventory`/`days` never return | IMPLEMENTED_AND_VERIFIED | `test/pharmacy-dashboard.e2e-spec.ts` rewritten to the live contract (explicit absence assertions for `customers`/`inventory`; removed `days` parameter ignored, not validated) → 6/6 |
| Q5 (Option A) | Suspended doctor rejected at the guard boundary, 401 preserved, no account enumeration, no PHI in audit | IMPLEMENTED_AND_VERIFIED | `JwtAccessStrategy` audits `auth.suspended_access_denied` before throwing 401 (repository-level audit to avoid module cycle); unit 7/7; `test/doctor-messaging.e2e-spec.ts` updated to the Q5 contract → 10/10 (exactly 2 guard-audit rows, 0 handler-audit rows) |
| Q6 (Option C) | Content sensitivity classification; patient-data-touching operations under full Care Circle coverage; non-sensitive content under its own gate | IMPLEMENTED_AND_VERIFIED | Canonical inventory 374/374 PASS (`docs/audit/care-circle-operation-inventory.csv`); content classification in §F; content e2e: `content-platform` 57/57, `content-operations` 8/8 |
| Q7 | Destructive/data-transforming migrations forward-only; `down` schema-only & reversible where offered, documented | IMPLEMENTED_AND_VERIFIED | `migration-revert-chain` 1/1 incl. new head; 1799800000000 `down` is documented fail-closed (removes the worker identity, never restores the any-context model) |
| Q8 | Changed + security-critical files lint-clean; no rule disables, no new `any`; baseline debt documented separately | PARTIALLY_IMPLEMENTED | All Phase-2-changed `src/**` files: 0 ESLint errors (§H lists the remaining test-file typed-lint debt, repo-wide supertest idiom, not introduced by this phase) |
| Q9 | RLS rollout ordered by risk; `measurement.records` + FORCE | IMPLEMENTED_AND_VERIFIED | Phase-1/2 migrations; restricted suites assert `relrowsecurity`+`relforcerowsecurity` on all 28 tables incl. measurement |
| Q10 | Background reports only within product contract, named identity, reauthorization at generation; subject-scoped cache invalidated on revocation; **Follow-up disabled** pending product semantics | PARTIALLY_IMPLEMENTED | Report/progress access resolves the live relationship at request time (`report-access.service`, `progress-access.service`); no follow-up type exists in the notification enum — unknown non-self clinical types fail closed. Follow-up activation itself: NOT_IMPLEMENTED (deliberately, per decision) |
| Q11 | Guardian / legal representative | BLOCKED_EXTERNAL_DECISION | No rule fabricated; no guardian access path exists or was invented |
| Q12 | Consent technical versioning; legal text pending Legal/Privacy; withdrawal separate & auditable; withdrawn consent never revives with a new relationship | PARTIALLY_IMPLEMENTED | `CURRENT_POLICY_VERSION` enforced at resolution; consent grant/withdraw audited; revocation-sync e2e 44/44. Legal text itself: BLOCKED_EXTERNAL_DECISION |
| Q13 | Retention durations for audit/snapshot/outbox/log/backup pending Legal/Privacy/Security/Ops; technical separation only | PARTIALLY_IMPLEMENTED | Stores separated per domain; no duration invented in code. Durations: BLOCKED_EXTERNAL_DECISION |
| Q14 | Idempotency-key retention default 90 days; no PHI in keys; expiry behaviour + safe cleanup | IMPLEMENTED_AND_VERIFIED | `IdempotencyRetentionService` (daily purge, `IDEMPOTENCY_RETENTION_DAYS`, invalid values fall back to 90, minimum safe 1 day, purge errors logged not thrown); unit 3/3 |
| Q15 | Duplicate/orphan relationships: report-first, no auto-merge, ambiguity blocks access, corrections auditable only | IMPLEMENTED_AND_VERIFIED | Both resolvers now block ambiguity (`AMBIGUOUS_RELATIONSHIP` view-audited denial; `RELATIONSHIP_AMBIGUOUS` 403 non-retryable); partial unique index `UQ_caregiver_active_subject_actor` prevents new duplicates; read-only report at `docs/audit/relationship-reconciliation-report.sql` (executed clean) |
| Q16 | CareTask MVP caregiver-only, ownership/assignment/lifecycle/idempotency, distinct from Reminder Occurrence | IMPLEMENTED_AND_VERIFIED | Phase-A implementation + inventory; assignee-scoped RLS read proven in phase-2 restricted suite (assignee reads own task without whole-record access) |
| Q17 | Medication transfer with full history: **disabled**; no current/legacy route may enable it; provenance & original subject preserved | IMPLEMENTED_AND_VERIFIED | No transfer route/service exists in the medication domain (only unrelated hit: pharmacy staff role vocabulary comment); patient-medication writes remain ownership-checked (restricted suite rejects cross-patient writes); history rows never rewritten |
| Q18 | Mood permission independent of Symptoms; sensitive domains default-off; explicit positive/negative tests | IMPLEMENTED_AND_VERIFIED | `SymptomLogService.lockAccess` + `SymptomLogController.createLog` resolve `LOG_MOOD` alone for mood-only writes; e2e in `care-circle-revocation-sync` (mood-only succeeds; item-with-mood-only → 403 and zero item rows); symptom unit 75/75; suite 44/44 |
| Q19 | YARA-owned notification engine (records/preferences/scheduling/inbox/outbox/retry/dedup/status/correlation); providers are delivery channels only; `PROVIDER_ACCEPTED ≠ DELIVERED`; relationship/consent/preference re-checked before dispatch; crash-after-accept covered | IMPLEMENTED_AND_VERIFIED | `notificationDispatcher.service.ts` maps provider accept to `PROVIDER_ACCEPTED` unless delivery confirmation is supported; dispatch-time authorization recheck (`notification-authorization.service`); `notification-delivery-truth` e2e 6/6 |
| Q20 | Third-party export disabled; self-export is a separate path | BLOCKED_EXTERNAL_DECISION | No third-party export route exists; report endpoints are authorized reads only; patient-initiated share codes re-validate on every follow-up read (`progress-share-code.service`) |
| Q21 | Full staging verification before production; runtime role non-owner without BYPASSRLS; migration/runtime role separation; no production claim without infrastructure sign-off | NOT_IMPLEMENTED | Role separation proven locally (`yara_runtime` NOSUPERUSER/NOBYPASSRLS vs migration owner). Staging execution + infrastructure sign-off are external (see §J) |
| Q22 | Three sequential gates; unit-test success alone passes none of them | IMPLEMENTED_AND_VERIFIED (as process) | Verdict issued per gate rules in §J |

## C. Mission verification

1. **RLS-CTX-01 & patient isolation** — Proven against real PostgreSQL under `yara_runtime` (not mocks): own-rows-only reads/writes in every domain, caregiver visibility follows Connection+consent lifecycle, no-context reads return 0, chat scoped by participation, health bridge account-scoped, FORCE on all tables, concurrency/pool-reuse covered in phase-A evidence. Suites: `rls-runtime-role` 10/10, `rls-patient-medication` 7/7, `rls-patient-record-phase2` 8/8.
2. **Authorization coverage** — Canonical inventory 374 operations, 374 PASS / 0 OPEN (`docs/audit/care-circle-operation-inventory.csv`, deny-by-default sweep over all routes).
3. **Offline / Replay / Revoke / Idempotency** — Replay reauthorizes at execution; revocation is effective immediately after commit (inventory: 235 operations tested, rest denied by design); idempotency keys payload-bound (215 operations); Q14 retention implemented this phase.
4. **Reports / Provenance / Export** — Report reads resolve the live relationship at generation; source provenance preserved on records; third-party export absent (Q20 blocked); prescription share/PDF remains outside RLS scope and fail-closed (DR-13).
5. **Audit / Outbox / Notification / Follow-up** — Audit written in the same transaction on covered paths; notification engine per Q19 with `PROVIDER_ACCEPTED ≠ DELIVERED` and UNKNOWN/reconciliation states; **Follow-up disabled** (Q10).
6. **Legacy / CareTask / Consent / Medication-history** — Legacy bridge migration proven (`care-circle-legacy-migration` 3/3, MIG-01 order); CareTask per Q16; consent per Q12; medication-history transfer disabled (Q17).
7. **Dependencies / Quality / Final verification** — `npm audit`: 0 critical / 0 high; OpenAPI check 305/305; tsc 0; build OK; this report.

## D. Changes implemented in Phase 2 (with evidence)

| # | Change | Files / symbols | Verification |
|---|---|---|---|
| 1 | DR-10 admin health withholding | `src/modules/admin-users/services/admin-user-detail.service.ts::getUserHealth` (`WITHHELD_ADMIN_POLICY`) | unit spec; tsc 0 |
| 2 | Q5 guard-boundary suspension rejection + audit | `src/modules/auth/strategies/jwt-access.strategy.ts` (`auth.suspended_access_denied`), `src/modules/auth/auth.module.ts` | unit 7/7; e2e `doctor-messaging` 10/10 |
| 3 | Q4 pharmacy contract alignment (tests) | `test/pharmacy-dashboard.e2e-spec.ts` | e2e 6/6 |
| 4 | Q14 idempotency retention | `src/modules/security/services/idempotency-retention.service.ts`, `security.module.ts` | unit 3/3 |
| 5 | Q18 mood-only gate split | `SymptomLogService.lockAccess`, `SymptomLogController.createLog` | unit 75/75; e2e 44/44 |
| 6 | DR-11 least-privilege contexts + `measurement-alert` identity | migration `1799800000000-RlsLeastPrivilegeContexts.ts`, `RlsContextService` (retired `admin-health`, added `measurement-alert`), `MeasurementAlertService.analyzeRecord`, RLS verifier expectations | unit 66/66 (security+measurement); restricted phase-2 8/8, patient-medication 7/7 |
| 7 | Q15 ambiguity fail-closed + reconciliation report | `AuthorizationPolicyService.canView` (`AMBIGUOUS_RELATIONSHIP`), `PatientAccessService.getActiveRelationship` (`RELATIONSHIP_AMBIGUOUS`), `docs/audit/relationship-reconciliation-report.sql` | unit 113/113 (authorization+userProfile); report executed on clean DB |
| 8 | Q8 lint remediation on all touched files | formatting + typed-lint fixes, no rule disables, no new `any` in `src` | ESLint 0 errors on all Phase-2-changed `src/**` files |

## E. Test & gate evidence (final run, 2026-11-04)

Full logs: `docs/audit/evidence/phase2-final-2026-11-04/`.

- `tsc --noEmit`: **0 errors** · `npm run build`: **OK**
- Unit: **1,638 passed / 16 skipped / 0 failed** (206 suites, 4 shards)
- e2e on `yara_care_test_clean` (file-by-file, real PostgreSQL/Redis): **278 passed / 0 failed** across 23 suites (incl. doctor-messaging 10/10, pharmacy-dashboard 6/6, care-circle-revocation-sync 44/44, content-platform 57/57 on a fresh DB — the suite asserts global audience counts and is cross-suite-state-sensitive by design)
- Restricted runtime role: **25/25** (`rls-runtime-role`, `rls-patient-record-phase2`, `rls-patient-medication`)
- Empty-DB gates: migration-baseline **5/5**, migration-revert-chain **1/1** (head incl. 17998, six-migration revert order), care-circle-legacy-migration **3/3**
- `openapi:check`: **PASS** (305/305) · `npm audit`: **0 critical, 0 high** (37 moderate / 3 low, transitive tooling)
- Inventory: **374 PASS / 0 OPEN**
- Skips are environment-gated suites that were each executed under their required conditions above (restricted role, dedicated empty DBs); no test was deleted, mocked away, or weakened. Two stale suites were updated to the *approved* contracts (Q4/Q5) and one RLS suite to the *tightened* DR-11 contract — every such update made assertions stricter or contract-current, never weaker.

## F. Content sensitivity classification (Q6-C)

From the canonical 374-operation inventory, the 83 `content` operations classify as:

- **Class A — patient-data-touching (10):** audience/targeting operations (`/content/admin/**/audience-*`, `/content/admin/segments/{id}/estimate`). These evaluate population facts through the named `content-targeting` RLS context. Coverage: full Care Circle/RLS evidence — migration 1799800000000 limits `content-targeting` to the medication + symptom/activity/routine domains it legitimately reads (chat and measurement are excluded); `content-platform` e2e proves counts derive from real, access-controlled data.
- **Class B — staff authoring/publishing (50):** admin article/campaign/segment management. No patient subject; staff permission gates apply (`content-operations` 8/8).
- **Class C — reader-facing (23):** feed/interaction operations, self-scoped to the authenticated reader.

No content operation requires a caregiver relationship (inventory: 83/83 `n/a (self-scoped or staff-scoped)`), and none may borrow one: patient-data contact happens only through the Class-A service context above.

## G. Open / blocked external decisions

- **Q11** Guardian/legal representative — BLOCKED; no access rule exists or was invented.
- **Q12** Consent legal text — BLOCKED (Legal/Privacy). Technical versioning/withdrawal implemented.
- **Q13** Retention durations (audit/snapshot/outbox/log/backup) — BLOCKED (Legal/Privacy/Security/Ops). No duration fabricated; idempotency retention (Q14, engineering default 90d) is the sole, decision-sanctioned exception.
- **Q20** Third-party export — BLOCKED/disabled. Self-export (patient share codes) remains a separate, re-validated path.
- **DR-10** Admin break-glass — out of scope, disabled.
- **Q10** Follow-up semantics — disabled pending product definition.
- **Q21** Staging verification & infrastructure sign-off — external; production readiness is **not** claimed.
- Professional (non-caregiver) data-access relationships — extension points only; nothing activated (Q1).

## H. Known limitations & baseline debt

- ESLint typed rules (`no-unsafe-*`) still report pre-existing errors in large e2e spec files (repo-wide supertest `response.body` idiom; e.g. `test/care-circle-revocation-sync.e2e-spec.ts`). All `src/**` files changed in Phase 2 are at 0 errors; the remaining debt is documented here per Q8 rather than mass-rewritten (rewriting hundreds of assertions would risk the security evidence itself). No rule was disabled and no `any` was added to `src`.
- `content-platform` asserts exact global audience counts; it must run on a fresh database (state-sensitive by design, verified 57/57 on a fresh DB).
- The `prescriptions` domain remains outside the Phase-2 RLS migration and fail-closed (DR-13), pending its own risk-ordered rollout (Q9).
- Provider delivery in this environment is disabled (no real provider configuration touched); notification truth is proven against the engine's state machine, not a live provider.

## I. Risks

- Duplicate/orphan relationship rows in any pre-existing production data would now **block** access for affected pairs (Q15 fail-closed) until reconciled via the report in `docs/audit/relationship-reconciliation-report.sql` — run it before any rollout.
- The narrowed service contexts (1799800000000) mean any unreviewed background reader using a borrowed context will now read zero rows; this is intended (fail-closed) but should be observed in staging logs.
- Verdict ceiling: without Q21 staging + infrastructure sign-off, no claim above `READY FOR SECURITY REVIEW` is legitimate.

## J. Production readiness (Q22)

- Gate 1 — **READY FOR SECURITY REVIEW: YES.** All backend-decidable decisions implemented and verified (§B, §E).
- Gate 2 — READY FOR CONTROLLED STAGING: **NO** (requires completed staging verification per Q21).
- Gate 3 — READY FOR PRODUCTION: **NO** (requires Gate 2 + external decisions in §G).

**Final verdict: `READY FOR SECURITY REVIEW`.**

## K. Appendix — key artifacts

- Migrations: `src/migrations/1799600000000-*`, `1799700000000-PatientRecordRlsPhase2.ts`, `1799800000000-RlsLeastPrivilegeContexts.ts`
- Inventory: `docs/audit/care-circle-operation-inventory.csv` (374 PASS)
- Reconciliation: `docs/audit/relationship-reconciliation-report.sql`
- Phase-A closure: `docs/audit/care-circle-phase-a-closure.md`
- Evidence: `docs/audit/evidence/care-circle-phase-a-closure-2026-11-04/`, `docs/audit/evidence/phase2-final-2026-11-04/`
- Gate commands: `npx tsc --noEmit`, `npm run build`, `npx jest --shard=N/4`, `npx jest --config test/jest-e2e.json <file>` (per file), restricted runs with `RUN_RLS_RESTRICTED_E2E=1` + `DB_USERNAME=yara_runtime`, `npm run openapi:check`, `npm audit`

_No commit, push, deploy, or production migration was performed._


---

## 7. Archive digest — documents consolidated on 2026-11-04

| Original path | Original title |
|---|---|
| `YARA_BACKEND_PHASE2_FINAL_VERIFICATION_REPORT.md` | YARA_BACKEND — Phase 2 Final Verification Report |
| `docs/audit/API_404_CONTRACT_MATRIX_FA.md` | ماتریس قرارداد Endpointهای YARA_APP و YARA_BACKEND |
| `docs/audit/API_404_MISMATCH_EVIDENCE_REPORT_FA.md` | گزارش شواهد ممیزی 404 و ناهم‌خوانی قرارداد API |
| `docs/audit/ARCHITECTURE_AND_DATA_FLOWS.md` | معماری و جریان‌های داده (Architecture & Data Flows) — یارا |
| `docs/audit/CARE-CIRCLE-AUDIT-COVERAGE.md` | پوشش audit و محدودیت آن |
| `docs/audit/CARE-CIRCLE-BACKEND-APP-INTEGRATION-CONTRACT-2026-11.md` | قرارداد موقت API برای Care Circle |
| `docs/audit/CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md` | Yara Care Circle — Backend Closure & Verification |
| `docs/audit/CARE-CIRCLE-BACKEND-FINAL-ARCHITECTURE-2026-11.md` | Care Circle — معماری فعلی بک‌اند |
| `docs/audit/CARE-CIRCLE-BACKEND-IMPLEMENTATION-REPORT-2026-11.md` | گزارش پیاده‌سازی Care Circle |
| `docs/audit/CARE-CIRCLE-BACKEND-MODULE-COMPLETION-REPORT-2026-11-04.md` | YARA Care Circle — گزارش تکمیل ماژول در بک‌اند |
| `docs/audit/CARE-CIRCLE-BACKEND-REMAINING-WORK-2026-11.md` | کارهای باز Care Circle |
| `docs/audit/CARE-CIRCLE-BACKEND-SECURITY-TEST-REPORT-2026-11.md` | گزارش آزمون امنیتی و راستی‌آزمایی Care Circle |
| `docs/audit/CARE-CIRCLE-CARETASK-VERIFICATION.md` | راستی‌آزمایی CareTask |
| `docs/audit/CARE-CIRCLE-CONSENT-MIGRATION-READINESS.md` | رضایت و آمادگی migration |
| `docs/audit/CARE-CIRCLE-IMPLEMENTATION-PLAN-2026-11.md` | Yara Care Circle — Backend Implementation Plan |
| `docs/audit/CARE-CIRCLE-NOTIFICATION-OUTBOX-READINESS.md` | آمادگی اعلان و outbox |
| `docs/audit/CARE-CIRCLE-OFFLINE-REVOCATION-VERIFICATION.md` | راستی‌آزمایی offline، replay و لغو دسترسی |
| `docs/audit/CARE-CIRCLE-REPORT-PROVENANCE-VERIFICATION.md` | گزارش، adherence و provenance |
| `docs/audit/CARE-CIRCLE-ROUTE-AUTHORIZATION-MATRIX.md` | ماتریس route و مجوز Care Circle — موجودی اجرایی |
| `docs/audit/FEATURE_INVENTORY.md` | موجودی قابلیت‌ها (Feature Inventory) — یارا |
| `docs/audit/LAUNCH_CHECKLIST.md` | چک‌لیست انتشار (Launch Checklist) — یارا |
| `docs/audit/LAUNCH_ROADMAP.md` | نقشهٔ راه لانچ (Launch Roadmap) — یارا |
| `docs/audit/MEDICATION_CATALOG_SEED_FINAL_REPORT_FA.md` | گزارش نهایی Seed کاتالوگ دارو |
| `docs/audit/MEDICATION_DETAILS_MANAGEMENT_FINAL_REPORT_FA.md` | گزارش نهایی «جزئیات و مدیریت دارو» (Medication Details & Management) |
| `docs/audit/MEDICATION_DETAILS_MANAGEMENT_VERIFICATION_REPORT_FA.md` | گزارش راستی‌آزمایی مستقل و سخت‌سازی نهایی «جزئیات و مدیریت دارو» |
| `docs/audit/OFFLINE_FIRST_MEDICATION_REMINDERS_FINAL_REPORT_FA.md` | گزارش نهایی: یادآور دارویی Offline-First |
| `docs/audit/PRODUCT_TECHNICAL_ASSESSMENT.md` | ممیزی جامع محصول و فنی — یارا (سلامت) |
| `docs/audit/REMINDER-MODULE-RELEASE-REVIEW.md` | بررسی آماده‌سازی ماژول یادآور، شاخص و فعالیت |
| `docs/audit/TECHNICAL_RISKS.md` | ریسک‌های فنی و محصولی (Technical Risks) — یارا |
| `docs/audit/care-circle-final-definition-of-done.md` | Yara Care Circle — Final Definition of Done (2026-11-04) |
| `docs/audit/care-circle-master-baseline.md` | Yara Care Circle — Master Baseline (2026-11-04) |
| `docs/audit/care-circle-mission-1-rls-closure.md` | Mission 1 — RLS and Patient Data Isolation (closure) |
| `docs/audit/care-circle-mission-2-authorization-closure.md` | Mission 2 — Authorization coverage for every operation (closure) |
| `docs/audit/care-circle-mission-3-offline-revocation-closure.md` | Mission 3 — Offline, revocation, replay and idempotency (closure) |
| `docs/audit/care-circle-mission-4-reports-provenance-closure.md` | Mission 4 — Reports, provenance and export (closure) |
| `docs/audit/care-circle-mission-5-audit-outbox-notifications-closure.md` | Mission 5 — Audit, Outbox and the Yara-owned notification engine (closure) |
| `docs/audit/care-circle-mission-6-legacy-caretask-consent-closure.md` | Mission 6 — Legacy, CareTask, Consent and medication history (closure) |
| `docs/audit/care-circle-mission-7-final-verification.md` | Mission 7 — Dependencies, quality and final verification (closure) |
| `docs/audit/care-circle-phase-a-closure.md` | Care Circle — Phase A closure (decision-independent engineering), 2026-11-04 |
| `docs/audit/care-circle-remaining-items-closure.md` | Care Circle — closure of the remaining items (2026-11-04) |
| `docs/design-system/DESIGN-SYSTEMS-AUDIT-FA.md` | گزارش ممیزی و مقایسهٔ دیزاین‌سیستم‌های یارا |
| `docs/design-system/README.md` | YARA Design System — Canonical Foundation |
| `docs/design-system/YARA-ACCEPTANCE-CHECKLIST.md` | YARA — Live Acceptance Checklist (Master Prompt execution) |
| `docs/design-system/YARA-FINAL-IMPLEMENTATION-REPORT-FA.md` | گزارش نهایی اجرا — یکدست‌سازی پریمیوم دیزاین‌سیستم یارا |
| `docs/design-system/YARA-FOLLOW-UP-CLOSURE-REPORT-FA.md` | گزارش بستن موارد باقی‌ماندهٔ دیزاین‌سیستم یارا |
| `docs/design-system/YARA-MASTER-PROMPT.md` | YARA — MASTER PROMPT |
| `docs/operations/OPS-003-OPENAPI-IMPLEMENTATION-REPORT.md` | OPS-003 — IMPLEMENTATION REPORT (Phase 0 · OpenAPI contract gate green) |
| `docs/operations/OPS-004-IMPLEMENTATION-REPORT.md` | OPS-004 — IMPLEMENTATION REPORT (Phase 0 · Product Decisions Ledger) |
| `docs/operations/OPS-005-IMPLEMENTATION-REPORT.md` | OPS-005 — IMPLEMENTATION REPORT (Phase 0.5 · Operations Core contract) |
| `docs/operations/OPS-005-OPERATIONS-CORE-CONTRACT.md` | OPS-005 — OPERATIONS CORE CONTRACT (Phase 0.5 · v1.0 · 2026-09-10) |
| `docs/operations/OPS-006-AUTHORIZATION-MODEL.md` | OPS-006 — AUTHORIZATION MODEL & POLICY-ENGINE DIRECTION (Phase 0.5 · v1.0 · 2026-09-10) |
| `docs/operations/OPS-006-IMPLEMENTATION-REPORT.md` | OPS-006 — IMPLEMENTATION REPORT (Phase 0.5 · Authorization model) |
| `docs/operations/OPS-007-IMPLEMENTATION-REPORT.md` | OPS-007 — IMPLEMENTATION REPORT (Phase 0.5 · Organization / membership / staff lifecycle) |
| `docs/operations/OPS-007-ORGANIZATION-STAFF-CONTRACT.md` | OPS-007 — ORGANIZATION / MEMBERSHIP / STAFF-LIFECYCLE CONTRACT (Phase 0.5 · v1.0 · 2026-09-10) |
| `docs/operations/OPS-008-IMPLEMENTATION-REPORT.md` | OPS-008 — IMPLEMENTATION REPORT (Phase 0.5 · Operational contracts) |
| `docs/operations/OPS-008-OPERATIONAL-CONTRACTS.md` | OPS-008 — OPERATIONAL CONTRACTS (Phase 0.5 · v1.0 · 2026-09-10) |
| `docs/operations/OPS-009-ARCHITECTURE-LOCK.md` | OPS-009 — ARCHITECTURE LOCK (Phase 0.5 FINAL · v1.0 · 2026-09-10) |
| `docs/operations/OPS-009-RELEASE-GATE-REPORT.md` | OPS-009 — RELEASE-GATE REPORT (Phase 0.5 FINAL · 2026-09-10) |
| `docs/operations/OPS-010-IMPLEMENTATION-REPORT.md` | OPS-010 — IMPLEMENTATION REPORT (Phase 1 · Staff account provisioning) |
| `docs/operations/OPS-011-IMPLEMENTATION-REPORT.md` | OPS-011 — IMPLEMENTATION REPORT (Phase 1 · Permission layer) |
| `docs/operations/OPS-012-IMPLEMENTATION-REPORT.md` | OPS-012 — IMPLEMENTATION REPORT (Phase 1 · Organization + membership) |
| `docs/operations/OPS-013-IMPLEMENTATION-REPORT.md` | OPS-013 — IMPLEMENTATION REPORT (Phase 1 · Doctor professional profile) |
| `docs/operations/OPS-014-IMPLEMENTATION-REPORT.md` | OPS-014 — IMPLEMENTATION REPORT (Phase 1 · Verification workflow for professionals) |
| `docs/operations/OPS-015-IMPLEMENTATION-REPORT.md` | OPS-015 — IMPLEMENTATION REPORT (Phase 1 · Minimum-necessary health access policy) |
| `docs/operations/OPS-016-IMPLEMENTATION-REPORT.md` | OPS-016 — IMPLEMENTATION REPORT (Phase 1 · Route-coverage guard + final Phase-1 gate) |
| `docs/operations/PHASE-1-IMPLEMENTATION-REPORT.md` | PHASE-1 IMPLEMENTATION REPORT — Identity / Permission / Organization Foundation (OPS-010 … OPS-016) |
| `docs/ops/OPS-001-IMPLEMENTATION-REPORT.md` | OPS-001 — IMPLEMENTATION REPORT (Phase 0 · DBMIG-002 closure) |
| `docs/ops/OPS-002-IMPLEMENTATION-REPORT.md` | OPS-002 — IMPLEMENTATION REPORT (Phase 0 · Repair the four red foundation specs) |
| `docs/ops/OPS-083-DEFERRED.md` | OPS-083 — DEFERRED (Phase 8 · Doctor treatment/plan actions) |
| `docs/ops/PHASE-3-IMPLEMENTATION-REPORT.md` | PHASE 3 IMPLEMENTATION REPORT — ADMIN FOUNDATION (OPS-030…034) |
| `docs/ops/PHASE-3-PREFLIGHT.md` | PHASE-3 PREFLIGHT REPORT (STEP 0 — OPS-030…034) |
| `docs/ops/PHASE-4-IMPLEMENTATION-REPORT.md` | PHASE 4 — IMPLEMENTATION REPORT (OPS-044 → OPS-047) |
| `docs/ops/PHASE-4-PREFLIGHT.md` | PHASE-4 PREFLIGHT REPORT (OPS-040…047 — Support Backend + Security) |
| `docs/ops/PHASE-5-IMPLEMENTATION-REPORT.md` | PHASE 5 — IMPLEMENTATION REPORT (Support Workspace UI) |
| `docs/ops/PHASE-5-OPS-051-IMPLEMENTATION-REPORT.md` | PHASE 5 — OPS-051 IMPLEMENTATION REPORT (Support Inbox UI) |
| `docs/ops/PHASE-5-OPS-052-054-BATCH-REPORT.md` | PHASE 5 — BATCH REPORT: OPS-052 → OPS-053 → OPS-054 (Support Workspace UI) |
| `docs/ops/PHASE-5-PREFLIGHT.md` | PHASE 5 PREFLIGHT NOTE (OPS-050…054) |
| `docs/ops/PHASE-6-IMPLEMENTATION-REPORT.md` | PHASE 6 — IMPLEMENTATION REPORT (OPS-060 → OPS-063) — FINAL |
| `docs/ops/PHASE-7-IMPLEMENTATION-REPORT.md` | PHASE 7 — PHARMACY WORKSPACE — IMPLEMENTATION REPORT |
| `docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md` | YARA — Final Owner Manual QA Runbook |
| `docs/release/FINAL-OWNER-QA-RUNBOOK-BUILD-REPORT.md` | BUILD REPORT — Final Owner Manual QA Runbook |
| `docs/release/OWNER-MANUAL-QA-CHECKLIST.md` | OWNER MANUAL QA CHECKLIST (Stage 4) |
| `docs/release/RELEASE-API-CONTRACT-MATRIX.md` | RELEASE API CONTRACT MATRIX (Stage 1) |
| `docs/release/RELEASE-AUDIT-REPORT.md` | RELEASE AUDIT REPORT — YARA Full Platform (Stage 1) |
| `docs/release/RELEASE-AUTOMATED-QA-REPORT.md` | RELEASE AUTOMATED QA REPORT (Stage 2D) |
| `docs/release/RELEASE-BUG-LEDGER.md` | RELEASE BUG LEDGER (Stage 2) |
| `docs/release/RELEASE-PLATFORM-INVENTORY.md` | RELEASE PLATFORM INVENTORY (Stage 1) |
| `docs/release/RELEASE-QA-MATRIX.md` | RELEASE QA MATRIX (Stage 2B) |
| `docs/release/RELEASE-RISK-REGISTER.md` | RELEASE RISK REGISTER (Stage 1 → carried through Stage 4) |
| `docs/release/RELEASE-ROUTE-MATRIX.md` | RELEASE ROUTE MATRIX (Stage 1) |
| `docs/release/RELEASE-SECURITY-REPORT.md` | RELEASE SECURITY REPORT (Stage 2C) |
| `docs/release/RELEASE-TEST-ENVIRONMENT-REPORT.md` | RELEASE TEST ENVIRONMENT REPORT (Stage 4) |
| `docs/release/RELEASE-TRUTHFULNESS-AUDIT.md` | RELEASE TRUTHFULNESS AUDIT (Stage 3) |
| `docs/release/RELEASE-VERIFICATION-PHASE-1-4-REPORT.md` | RELEASE VERIFICATION — PHASES 1–4 FINAL REPORT |
| `docs/release/TEMP-QA-ACCESS.md` | TEMP QA ACCESS (Stage 4) |
| `docs/release/TEST-ACCOUNTS-AND-DATA.md` | TEST ACCOUNTS AND DATA (Stage 4) |
| `docs/security/care-circle-attack-surface.md` | Care Circle — Attack Surface |
| `docs/security/care-circle-audit-policy.md` | Care Circle — Audit Policy |
| `docs/security/care-circle-consent-model.md` | Care Circle — Consent Model |
| `docs/security/care-circle-data-provenance.md` | Care Circle — Data Provenance |
| `docs/security/care-circle-final-verification.md` | Care Circle — Final Verification (Freeze Evidence) |
| `docs/security/care-circle-migration-safety.md` | Care Circle — Migration Safety |
| `docs/security/care-circle-offline-security.md` | Care Circle — Offline / Replay Security |
| `docs/security/care-circle-open-decisions.md` | Care Circle — Open Decisions (Decision Records) |
| `docs/security/care-circle-rls-assessment.md` | Care Circle — RLS Assessment |
| `docs/security/care-circle-route-authorization-matrix.md` | Care Circle — Route Authorization Matrix |
| `docs/security/care-circle-security-assessment.md` | YARA Care Circle — ارزیابی امنیتی بک‌اند |
| `docs/security/care-circle-threat-model.md` | Care Circle — Threat Model و یافته‌ها |
| `docs/security/care-circle-transaction-and-revocation.md` | Care Circle — Transaction، Lock و Revocation |
| `docs/templates/README-medication-indications-fa.md` | قالب رابطهٔ دارو و علت مصرف — نسخهٔ مقدماتی |
| `docs/ui-audit/PHASE-10-NOTIFICATIONS-AUDIT-ANALYTICS-REPORT.md` | PHASE 10 — NOTIFICATIONS / AUDIT / ANALYTICS GLUE — FINAL REPORT |
| `docs/ui-audit/PHASE-11-INTEGRATION-E2E-SECURITY-REPORT.md` | PHASE 11 — Integration / E2E / Security / Performance Validation Report |
| `docs/ui-audit/PHASE-8-DOCTOR-WORKSPACE-REPORT.md` | PHASE 8 — DOCTOR WORKSPACE — IMPLEMENTATION REPORT |
| `docs/ui-audit/PHASE-9-CONTENT-ADMIN-REPORT.md` | PHASE 9 — CONTENT / AUDIENCE / JOURNEY / CAMPAIGN ADMIN — FINAL REPORT |
| `docs/ui-audit/ops-113-explain-evidence.md` | OPS-113 — Query performance & index evidence (Phase 11) |
| `src/modules/content/ARCHITECTURE.md` | Personalised Content Platform — Phase 1 |

_Retained outside this file (living artifacts, not reports): `README.md`,
`openapi/CHANGELOG.md`, module seed READMEs under `src/**/seeds/`, the CSV /
SQL artifacts and the evidence logs listed at the top of this document._
