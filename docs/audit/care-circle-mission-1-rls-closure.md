# Mission 1 — RLS and Patient Data Isolation (closure)

**Verdict: PASS** · gate closed on 2026-11-04 · `RLS-CTX-01` closed, `RLS-BG-01`/`RLS-ADMIN-01` fail closed and documented.

## 1. The defect being closed

`DbContextMiddleware` issued

```sql
SELECT set_config('app.user_id', $1, true)
```

from an Express middleware. `set_config(..., true)` is **transaction-local**, and
a middleware query runs in its own implicit transaction on a connection borrowed
from the pool. Consequences:

* the setting was gone before any handler statement ran, so every RLS policy
  evaluated `current_setting('app.user_id', true) = NULL`;
* under the non-owner runtime role, `measurement.records` therefore returned
  **0 rows** — including for the patient who owned them (`[rls] own rows visible
  over HTTP with runtime role: 0` in the previous mission's evidence);
* the only way to make the product work was to run the API as the table owner or
  superuser — the exact configuration in which PostgreSQL silently **ignores**
  row-level security.

That is a security anti-pattern with a data-leak failure mode, not a cosmetic bug.

## 2. What was implemented

| Component | File | Role |
| --- | --- | --- |
| Actor carrier | `src/modules/security/rls/request-actor-context.ts` | `AsyncLocalStorage` store holding the **verified** actor (`req.user.user_id`); never populated from client input |
| Context binder | `src/modules/security/services/rls-context.service.ts` | `withActor()` opens one transaction, applies `set_config(..., true)` on **that** connection and runs the callback against its `EntityManager`; `applyActor()` reuses an existing transaction; `assertActor()` fails closed on missing/malformed actor; `enforcementStatus()` reports whether the connected role actually enforces RLS |
| Wiring | `src/modules/security/interceptors/request-actor-context.interceptor.ts` (global `APP_INTERCEPTOR`) | Subscribes the handler **inside** `AsyncLocalStorage.run`, so the whole downstream chain observes the actor |
| Modules | `SecurityModule` exports `RlsContextService`; measurement/progress/admin-users import it | one mechanism, no parallel authorization system |
| Read paths | `MeasurementRecordService.list/getForPatient`, `MeasurementAnalyticsService.{average,minMax,countRecords,lastRecord,trend}`, `MeasurementTrendService.lastValues`, `ProgressMeasurementAggregationService.fetchRows`, `DoctorDashboardQuery.{latestMeasurements,abnormalReadings}`, `MeasurementAlertService.analyzeRecord` | every access to the two RLS-protected tables now runs inside the actor-bound transaction |
| Write path | `MeasurementRecordService.create` | `applyActor()` applied to the **same** transaction as the authorization lock, the insert, the idempotency key and the audit row |
| Retired control | `src/modules/security/middleware/db-context.middleware.ts` | no longer issues the ineffective autocommit `set_config`; documented as a shim |

Two additional defects found while wiring the read paths:

1. `DoctorDashboardQuery.abnormalReadings(recipientId)` **ignored its argument**
   and returned the first 20 abnormal components of the whole table — a
   cross-patient read. It is now joined to the requested recipient and the actor
   context.
2. `ProgressMeasurementAggregationService.fetchRows()` swallowed every error and
   returned `[]`. Under RLS that turns "security context missing" into "this
   patient has no measurements". A fail-closed context error is now re-thrown;
   only genuine query errors degrade (unchanged behaviour).

## 3. Evidence — commands, environment, results

```
# infrastructure
postgres 17.11 @ 127.0.0.1:55439   (yara_care_test, yara_care_test_restricted)
redis 8      @ 127.0.0.1:56379
role yara_runtime: NOSUPERUSER, NOBYPASSRLS, no table ownership

# migrations (owner role) + privileges
npm run migration:run          # 64 migrations, 0 pending (both databases)
GRANT USAGE/SELECT,INSERT,UPDATE,DELETE/USAGE,SELECT ... TO yara_runtime

# the gate
RUN_RLS_RESTRICTED_E2E=1 DB_NAME=yara_care_test_restricted \
DB_USERNAME=yara_runtime DB_PASSWORD=… DB_SEED_USERNAME=yara_test \
npx jest --config ./test/jest-e2e.json test/rls-runtime-role.e2e-spec.ts --runInBand
→ Tests: 10 passed, 10 total
```

| # | Test | What it proves | Result |
| --- | --- | --- | --- |
| 1 | connects as a non-owner, non-BYPASSRLS role with canonical policies | the runtime credential cannot bypass RLS; 6 policies exist | PASS |
| 2 | patient sees only own rows, hides others even by direct id | policy scoping on `records` | PASS |
| 3 | writes claiming another patient / another caregiver identity are rejected | `WITH CHECK` on policy | PASS (`row-level security policy`) |
| 4 | caregiver follows live Connection + consent + permission (revoke → 0, withdrawal → 0) | revocation is enforced in SQL, not just in app code | PASS |
| 5 | **HTTP read returns the owner their own rows** and never the other patient's; foreign id → 404 | *this is the test that used to log 0* | PASS |
| 6 | 10 concurrent HTTP reads by two patients on the shared pool stay separated | no cross-request context bleed | PASS |
| 7 | HTTP write through RLS keeps real attribution (`recorded_by_user_id = actor`), invisible to the other patient | write path + attribution | PASS |
| 8 | caregiver write after revocation → 403/404 **and** zero rows persisted | denial does not mutate data | PASS |
| 9 | no actor bound → `RLS_CONTEXT_MISSING`; malformed actor → `RLS_CONTEXT_INVALID` | fail closed, no silent empty result | PASS |
| 10 | pooled connection without fresh context returns 0 rows | `[rls] pooled rows without fresh context: 0` | PASS |

Regression: `test/care-circle-revocation-sync.e2e-spec.ts` → **43/43 PASS** after
the change; unit scope `measurement/progress/security/admin-users` → **187/187 PASS**.

Evidence files:
`docs/audit/evidence/care-circle-missions-2026-11-04/mission-1-rls-runtime-role.log`,
`…/mission-1-care-circle-regression.log`.

## 4. Scope boundaries and honest limits

* **RLS coverage is two tables** (`measurement.records`, `measurement.record_components`).
  Every other patient-scoped table is protected by application authorization
  (`PatientAccessService`) only. Extending RLS to medication/intake/plan/audit
  tables is a schema-wide project (one migration + policy set + read-path
  rewrite per table) and is **not** claimed here. See
  `docs/security/care-circle-rls-assessment.md`.
* **`RLS-BG-01` (OPEN, fail-closed).** Queue workers have no authenticated actor.
  `MeasurementAlertService.analyzeRecord()` therefore raises
  `RLS_CONTEXT_MISSING` instead of silently reading zero rows. Its business logic
  is still a stub (`TODO: real threshold logic`), so nothing user-visible is lost,
  but a reviewed background security context must be designed before measurement
  alerts can be processed. No impersonation shortcut was invented.
* **`RLS-ADMIN-01` (OPEN, fail-closed, decision).** The measurement policies model
  exactly two subjects: the patient themself and a caregiver inside a live
  Connection. There is **no admin branch**, so `GET admin/users/:id/health` under
  the runtime role withholds the measurements section. Rather than letting that
  read as "this patient has no measurements", the response now carries
  `measurement_read_policy: { mode: 'DENIED_BY_RLS' | 'NOT_ENFORCED', detail }`.
  Modelling admin L2 break-glass access (with reason + audit) is a
  product/security decision, tracked as an open item — not invented here.
* **Nesting rule.** `RlsContextService.withActor()` opens a transaction. Code that
  already owns one must call `applyActor(manager, actor)` instead, so the context
  is applied to the same connection rather than a second one.
* The runtime role still holds `SELECT/INSERT/UPDATE/DELETE` on every schema
  (granted for the API to function). Row filtering, not privilege removal, is
  what isolates patients; column-level grants are a separate hardening step.

## 5. Acceptance gate

| Criterion | Result |
| --- | --- |
| Every relevant test passes | PASS (10/10 RLS, 43/43 Care Circle, 187/187 unit) |
| Runtime-role restrictions proven | PASS (non-owner, non-BYPASSRLS, no ownership) |
| Context bound to the exact connection/transaction | PASS (single-transaction `set_config(..., true)` + same `EntityManager`) |
| Pool leakage tests pass | PASS (0 rows without fresh context) |
| Cross-patient HTTP isolation passes | PASS (404 / absent row / write rejected) |
| Missing context fails closed | PASS (`RLS_CONTEXT_MISSING`) |
| No unresolved P0 RLS issue | PASS (`RLS-CTX-01` closed; background/admin items fail closed and are documented) |

---

## Addendum (2026-11-04) — RLS extended to `medication.patient_medications`

`1799600000000-PatientMedicationRls.ts` applies the same three-subject model to
the medication record: the patient, a caregiver inside a live `caregiver`
Connection with a current `granted` consent (policy v1.1) and the matching
permission in **both** the connection and the consent snapshot, and a **named**
system context (`app.rls_service`) that can only SELECT.

Proof: `test/rls-patient-medication.e2e-spec.ts` (7/7) plus the existing
`test/rls-runtime-role.e2e-spec.ts` → **17/17** under `yara_runtime`
(NOSUPERUSER, NOBYPASSRLS, owns nothing). The startup verifier now also refuses to
boot a non-owner role when any of the four policies or `relrowsecurity` on the
medication table is missing.

Eight call sites that would have silently returned empty lists under the runtime
role were fixed (reports, progress months and doses, admin L2, support,
content targeting and estimate, pharmacy refill center, doctor plan count). The
doctor count fails closed with `policy: 'DENIED_BY_RLS'` instead of reporting a
false zero — DR-13.

Still OPEN: the same rollout for the remaining patient tables (intake, adherence,
inventory, symptoms, activity, routine, chats, observations, prescriptions).

## Addendum (2026-11-04) — RLS phase 2

`1799700000000-PatientRecordRlsPhase2.ts` extends the same model to the
medication child tables, symptoms (+items/plans), activity (+plans/stats),
routines (+blocks/items/tasks), `care_tasks`, the health bridge and chat
(participation-scoped), and `FORCE`s the measurement tables. Proof:
`test/rls-patient-record-phase2.e2e-spec.ts` (7/7) under `yara_runtime`;
restricted set now 24/24. Excluded pending DR-13/DR-11: `prescriptions`,
share-code/access-log and PDF-job tables. See
`docs/audit/care-circle-phase-a-closure.md` §1.
