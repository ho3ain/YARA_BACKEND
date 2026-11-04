# Care Circle — Phase A closure (decision-independent engineering), 2026-11-04

Scope: `YARA_BACKEND` only. No commit/push/deploy, no migration against real
data, APP/PANEL/WEBSITE untouched. This document covers part (الف) of the
remaining-items list — the work that needed **no** external decision. Where an
item turned out to depend on an open question (Q1–Q22), it is named as such
and left fail-closed rather than invented.

Every number below comes from an executed command; logs live in
`docs/audit/evidence/care-circle-phase-a-closure-2026-11-04/`.

---

## 1. RLS phase 2 — DONE for every table with an unambiguous subject

Migration `1799700000000-PatientRecordRlsPhase2.ts`, same three-subject model
as phases 1 (patient / caregiver in a live Connection with current consent +
permission in both snapshots / named system context, SELECT only), `FORCE ROW
LEVEL SECURITY` everywhere:

| Domain | Tables |
| --- | --- |
| Medication children | `medication_intake_logs`, `medication_adherence`, `medication_inventory`, `medication_plans`, `medication_inventory_events`, `medication_streak` |
| Symptoms | `symptom_logs`, `symptom_log_items`, `symptom_plans`, `symptom_plan_items`, `symptom_reminder_links` |
| Activity | `activity_logs`, `activity_plans`, `activity_daily_stats`, `activity_reminder_links`, `reminder_interactions` |
| Routines | `routines`, `blocks`, `items`, `tasks` (subject is `patient_id` — **not** `owner_user_id`, which is the creator and may be a caregiver; using it would have kept access alive after revocation) |
| Care tasks | `care_tasks` (+ assignee read/update-own policy, no create/reassign) |
| Health bridge | `health_observations`, `health_connectors` (strictly account-scoped) |
| Chat | `chat_conversations`, `conversation_participants`, `chat_messages` (participation-scoped; the participant policy checks `user_id = actor` because a self-referencing policy recurses infinitely in PostgreSQL) |

Also: `measurement.records` / `record_components` are now `FORCE`d, closing
the phase-1 asymmetry where the table owner bypassed measurement policies.

The startup verifier (`RlsInitializerService`) now derives its expected-policy
list from the migration itself (`PATIENT_RECORD_PHASE2_POLICY_NAMES`) and
refuses to boot a non-owner role when any phase-2 table lacks row security.

Proof under the real runtime role (`yara_runtime`, NOSUPERUSER/NOBYPASSRLS):
`test/rls-patient-record-phase2.e2e-spec.ts` **7/7** (own-row isolation in ten
tables, consent-withdrawal invisibility, cross-patient write rejection,
system-context read-only, health account scoping, chat participation,
care-task assignee). Full restricted set: **24/24**.

**Explicitly excluded (decision-dependent, fail-closed at the app layer):**
`prescription.prescriptions` (pharmacist write model = Q1/DR-13),
`progress.view_share_codes` / `share_access_logs` / `pdf_export_jobs`
(anonymous share access + background writes = Q3/DR-11). Call-site context
propagation for domain services that still query the newly protected tables
through pool repositories (intake/inventory/symptom/activity/routine/health/
chat writers) is the remaining runtime-role rollout step: under the owner role
they are unaffected, under a non-owner role they fail closed rather than leak;
the read paths already actor-bound in earlier phases (reports, progress
aggregations, adherence access) cover the clinical read surfaces.

## 2. The 88 open operations — DONE (374/374)

`test/content-operations.e2e-spec.ts` **8/8**: per-operation positive
(authorized actor, real state verified in DB), negative (reader → 403 and
anonymous → 401 on **every** admin route; anonymous → 401 on reader routes)
and cross-user isolation (saved/preferences/journey progress) for all 83
content operations, plus `GET /conditions`, the three measurement-catalog
operations and `GET /measurement/analytics/trend` (own patient 200, foreign
patient refused). Inventory: **374 PASS / 0 OPEN**.

### A real bug this found (fixed)

`POST /content/admin/campaigns/activation/run` returned 500 on every call:
`ContentPublicationScheduler` wrote a single audit row with
`entityId: 'sweep'` into a uuid column. The sweep had already run when the
request failed. Fix: one audit row per affected campaign
(activated/completed/skipped) with that campaign's id. The endpoint now
returns 200 and the audit trail is per-campaign, which is what an auditor
wants anyway.

## 3. MIG-01 — DONE, proven

`test/migration-revert-chain.e2e-spec.ts` **1/1** on an empty database: the
full chain (66 migrations) runs; the five newest revert one by one in the
only safe order (phase-2 RLS → medication RLS → refresh-token hash →
measurement RLS → consent) — after which the consent table is gone and zero
caregiver policies remain; the chain then re-runs to head with all policies
restored. Revert is no longer "documented", it is gated.

## 4. Lint — touched files at zero; legacy debt measured, not hidden

All files created or modified in this phase: **0 errors** (one supertest
typing warning also fixed). The repo-wide pre-existing debt was re-measured
per directory (e.g. `src/migrations` ≈ 800 problems, `test/` ≈ 1,500, most of
them auto-fixable formatting in files this mission did not touch). Mass
`--fix` across legacy migration/test files was **not** performed: it would
rewrite hundreds of untouched files for cosmetic gain and bury the phase's
real diff. The gate that matters — "nothing new introduced" — holds.

## 5. Items from part (الف) that wait for your answers (ب)

- `pharmacy-dashboard` stale suite → **Q4** (dashboard contract).
- `doctor-messaging` test 10 audit-on-deny → **Q5**.
- `prescriptions` + share/PDF tables under RLS → **Q1/Q3** (staff & background
  write models).
- Background generation / cached artifacts (4.6), follow-up execution (5.8)
  → **Q10** (no behaviour invented).

## 6. Gates (this run)

| Gate | Result |
| --- | --- |
| `tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| Unit shards | **1,629 passed / 16 skipped / 0 failed** (200 suites) |
| e2e on clean migrated DB (23 suites) | **272 passed / 6 failed / 3 skipped** — the 6 are the two pre-existing stale suites (Q4/Q5) |
| e2e RLS restricted (`yara_runtime`) | **24/24** |
| Migration baseline (empty DB) | **5/5** |
| Migration revert chain (MIG-01) | **1/1** |
| `openapi:check` | 305/305, 0 mismatch |
| `npm audit` | high 0, critical 0 |
| Lint (touched files) | 0 errors |

## 7. Verdict

Part (الف) is complete for everything that does not depend on an external
decision. The overall backend verdict remains **`NOT_READY`** until part (ب)
(Q1–Q22, above all Q1–Q3 for the staff/background RLS write models, Q4/Q5 for
the two stale suites, and Q7/Q19/Q21 for provider and production rollout).
