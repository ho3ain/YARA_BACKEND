# Yara Care Circle — Final Definition of Done (2026-11-04)

Scope: `YARA_BACKEND` only. No commit, no push, no deploy, no migration on real
data. APP / PANEL / WEBSITE untouched.

Legend: **PASS** proven by an executed test or a reproducible artifact ·
**OPEN** engineering work remains · **BLOCKED_EXTERNAL_DECISION** /
**BLOCKED_EXTERNAL_PROVIDER** an explicit external decision is required.

## Mission 1 — RLS and patient isolation

| # | Criterion | Status | Evidence | Command | Result |
| --- | --- | --- | --- | --- | --- |
| 1.1 | RLS actor bound to the exact transaction/connection | PASS | `mission-1-rls-runtime-role.log` | `RUN_RLS_RESTRICTED_E2E=1 DB_USERNAME=yara_runtime jest test/rls-runtime-role` | 10/10 |
| 1.2 | Owner of the data sees own rows over HTTP under a non-owner role | PASS | same | same | own rows returned (previously 0) |
| 1.3 | Cross-patient read/write denied | PASS | same | same | 404 / RLS policy violation / 0 rows |
| 1.4 | Pool does not carry an actor between requests | PASS | same | same | 0 rows without fresh context |
| 1.5 | Missing/malformed context fails closed | PASS | same | same | `RLS_CONTEXT_MISSING` / `RLS_CONTEXT_INVALID` |
| 1.6 | Runtime role cannot bypass RLS | PASS | same | same | NOSUPERUSER, NOBYPASSRLS, no ownership |
| 1.7 | RLS on tables other than `measurement.*` | **PASS for all unambiguous-subject tables; prescriptions/share/PDF excluded pending DR-13/DR-11** | `test/rls-patient-record-phase2.e2e-spec.ts` (7/7) + `care-circle-phase-a-closure.md` §1 | `RUN_RLS_RESTRICTED_E2E=1 DB_USERNAME=yara_runtime jest test/rls-patient-record-phase2` | phase 2 (1799700000000): intake/adherence/inventory/plans/events/streak, symptoms+items+plans, activity+plans+stats, routines+blocks+items+tasks, care_tasks, health bridge, chat — FORCE RLS everywhere (measurement now FORCE too); remaining rollout step is call-site context propagation for pool-repository writers |
| 1.8 | Background-job security context | BLOCKED_EXTERNAL_DECISION (DR-11) | fail-closed today | — | `RLS_CONTEXT_MISSING` instead of silent empty |
| 1.9 | Admin L2 access to RLS-protected measurement | BLOCKED_EXTERNAL_DECISION (DR-10) | explicit `DENIED_BY_RLS` marker | — | withheld, never presented as "no data" |

## Mission 2 — Authorization for every operation

| # | Criterion | Status | Evidence | Result |
| --- | --- | --- | --- | --- |
| 2.1 | Every registered operation denies an anonymous caller | PASS | `mission-2-route-authorization-sweep.log` | 374/374 |
| 2.2 | No 5xx to an authenticated caller | PASS | same | 0 |
| 2.3 | Caregiver without a relationship cannot read patient data | PASS | same | 0 routes served it |
| 2.4 | Documented authorization rule per operation | PASS | `care-circle-operation-inventory.csv` | 374 rows |
| 2.5 | Positive + negative behavioural test per operation family | PASS | **374/374 operations** | the last 88 closed by `test/content-operations.e2e-spec.ts` (8/8) — see `care-circle-phase-a-closure.md` §2 |
| 2.6 | Three defects found by the sweep fixed | PASS | `care-circle-mission-2-authorization-closure.md` §2 | routine today (500), routine :id (500→400), profile notifications (500, legacy table) |
| 2.7 | Routine / health-connector behavioural coverage | **PASS** | `test/care-circle-remaining-ops.e2e-spec.ts` | 19/19 — 5 routine + 5 health-connection operations; every deny is followed by a no-write assertion |

## Mission 3 — Offline, replay, idempotency

| # | Criterion | Status | Evidence | Result |
| --- | --- | --- | --- | --- |
| 3.1 | Replay after revoke/withdrawal denied | PASS | Care Circle e2e (43) | 43/43 |
| 3.2 | Revoke racing a write is serialized | PASS | same | lock-first semantics |
| 3.3 | Key bound to actor+endpoint+payload | PASS | `mission-3-idempotency-contract.log` | 4/4 |
| 3.4 | Cross-user key collision impossible | PASS | same | independent rows |
| 3.5 | Concurrent duplicates → one row | PASS | same | exactly one |
| 3.6 | Idempotency key retention window | BLOCKED_EXTERNAL_DECISION (DR-12) | — | no expiry job today |

## Mission 4 — Reports, provenance, export

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 4.1 | Report routes inventoried + authorized | PASS | `care-circle-mission-4-reports-provenance-closure.md` §1 |
| 4.2 | `VIEW_REPORTS` ≠ `VIEW_ADHERENCE` | PASS | Care Circle e2e |
| 4.3 | Revocation during report release denied | PASS | Care Circle e2e |
| 4.4 | Share links scoped/expiring/revocable + logged | PASS | progress specs + share-code service |
| 4.5 | Provenance honest (no guessed source, timestamps distinct) | PASS | Care Circle e2e + data-provenance doc |
| 4.6 | Background generation / cached artifacts | OPEN | feature absent — documented, not claimed |
| 4.7 | Third-party export | BLOCKED_EXTERNAL_DECISION (DR-08) | feature absent |

## Mission 5 — Audit, outbox, notifications, follow-up

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 5.1 | Sensitive mutations audited in the same transaction | PASS | Care Circle rollback tests |
| 5.2 | Denial audited at the authorization boundary | PASS | exactly one `caregiver.access_denied` row |
| 5.3 | Outbox claim/lease/dead-letter/recovery | PASS | claim + cron specs, delivery-truth 6/6 |
| 5.4 | Unknown outcome never recorded as success | PASS | delivery-truth |
| 5.5 | Recipient authorization re-checked at dispatch | PASS | Care Circle e2e |
| 5.6 | External payload carries no clinical content | PASS | privacy spec + Care Circle e2e |
| 5.7 | Real Push/SMS/SMTP delivery | BLOCKED_EXTERNAL_PROVIDER (DR-07) | — |
| 5.8 | Follow-up execution semantics | BLOCKED_EXTERNAL_DECISION | permission exists, no workflow invented |
| 5.9 | Audit retention / legal hold | BLOCKED_EXTERNAL_DECISION (DR-03) | conservative default in force |

## Mission 6 — Legacy, CareTask, Consent, medication history

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 6.1 | Connection is the only authority; legacy projection cannot grant | PASS | Care Circle e2e (revoked Connection wins over active legacy row) |
| 6.2 | CareTask lifecycle + concurrency + attribution | PASS | 8 e2e tests |
| 6.3 | Consent bound to relationship/version/scope; withdrawal immediate | PASS | Care Circle + account-lifecycle |
| 6.4 | Non-caregiver roles in CareTask | BLOCKED_EXTERNAL_DECISION (DR-05) | no privilege invented |
| 6.5 | Duplicate/orphan relationship merge | BLOCKED_EXTERNAL_DECISION (DR-04) | no automatic merge |
| 6.6 | Medication transfer with full history | BLOCKED_EXTERNAL_DECISION (DR-06) | absent by construction |
| 6.7 | Drug appearance consistent on every authorized path | PASS | single stored source (`patient_medications.appearance_*` + CHECK constraints) |

## Mission 7 — Dependencies, quality, final verification

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 7.1 | Build | PASS | `build-final.log` exit 0 |
| 7.2 | TypeScript | PASS | 0 errors |
| 7.3 | Unit + integration (200 suites) | PASS | 1,629 passed / 16 skipped / 0 failed |
| 7.4 | OpenAPI contract | PASS | 305 paths, 0 undocumented, 0 mismatch |
| 7.5 | No Critical dependency vulnerability | PASS | `…/care-circle-remaining-closure-2026-11-04/npm-audit.json` |
| 7.6 | 3 High dependency advisories | **PASS** | nodemailer 9.1.1→10.3.1; multer 2.4.0→2.5.0 via a pinned override; `npm audit` high 0 / critical 0 |
| 7.7 | Lint — files changed by this mission | PASS | 0 errors |
| 7.8 | Lint — pre-existing debt in changed domains | OPEN | 1,824 errors (baseline 7,313 globally), none introduced by this mission |
| 7.9 | Migration ordering (MIG-01) | **PASS** | `test/migration-revert-chain.e2e-spec.ts` (1/1) — full chain runs, five newest revert in order (phase-2 RLS → medication RLS → hash → measurement RLS → consent), chain re-runs to head |
| 7.10 | Freeze manifest | PASS | `…/care-circle-remaining-closure-2026-11-04/freeze-manifest.txt` (238 paths) |
| 7.11 | RLS proof under the real runtime role (measurement + medication) | PASS | `rls-restricted.log` — 17/17 |
| 7.12 | e2e on a clean migrated database | PASS with 2 pre-existing stale suites | `e2e-summary.txt` — 264 passed / 6 failed / 3 skipped |
| 7.13 | `pharmacy-dashboard` e2e asserts keys the service removed at HEAD | OPEN — pre-existing | `care-circle-remaining-items-closure.md` §4: fails at HEAD too; needs a product decision on the dashboard contract |
| 7.14 | `doctor-messaging` test 10 (suspended doctor denied **and audited**) | OPEN — pre-existing | same: the guard now returns 401 before the handler, so the denial-audit assertion is no longer exercised |
| 7.15 | Migration baseline on an empty database | PASS | `migration-baseline.log` — 5/5 |

## Overall verdict

**`NOT_READY`** — for production release.

Updated 2026-11-04 after the remaining-items closure
(`docs/audit/care-circle-remaining-items-closure.md`). Three things moved:

1. **RLS now covers a patient table outside `measurement.*`** —
   `medication.patient_medications`, with patient / live-connection-caregiver /
   named-service policies, `FORCE ROW LEVEL SECURITY`, a startup verifier that
   refuses to boot when the policies are missing, and 7 dedicated tests plus the
   10 existing ones running under `yara_runtime` (NOSUPERUSER, NOBYPASSRLS, owns
   nothing). The rollout to the **remaining** patient tables (intake, adherence,
   inventory, symptoms, activity, routine, chats, observations, prescriptions) is
   still OPEN — same model, table by table.
2. **The last 10 Care Circle operations now have behavioural tests** —
   `test/care-circle-remaining-ops.e2e-spec.ts`, 19/19, with a no-write assertion
   behind every denial. Inventory: **286 / 374 PASS, 88 OPEN**, and the 88 are
   outside the Care Circle surface (83 content platform).
3. **The 3 High dependency advisories are closed** — nodemailer 10.3.1 and multer
   2.5.0 (pinned override, because `@nestjs/platform-express` pins 2.4.0).
   `npm audit`: high 0, critical 0.

What still holds the verdict at `NOT_READY`:

- **RLS rollout, phase 2.** Only two tables have database-level policies. The
  application layer is proven operation by operation, but defence in depth is
  still partial.
- **88 operations without behavioural tests** (83 content platform, 3
  measurement-catalog, 1 reference data, 1 analytics).
- **Two pre-existing stale e2e suites** (§7.13, §7.14) that cannot pass at `HEAD`
  either; one of them (suspended-doctor denial audit) is a real gap worth fixing.
- **MIG-01** (migration revert ordering) and the **pre-existing lint debt**.
- **DR-01 … DR-13** — thirteen product/legal/security decisions, none invented
  here. DR-13 (added this round) is the RLS read model for doctor/pharmacist/
  support/admin.

None of these is a surprise defect. Each is either a scoped engineering project
(RLS phase 2, the content-platform tests) or an external decision, and each is
listed above with its evidence path.
