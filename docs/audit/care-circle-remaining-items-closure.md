# Care Circle — closure of the remaining items (2026-11-04)

Scope: `YARA_BACKEND` only. No commit, no push, no deploy, no migration against
real data. APP / PANEL / WEBSITE untouched.

This document records the three items the final Definition of Done left open:

- **(a)** RLS for patient-scoped tables beyond `measurement.*`;
- **(b)** behavioural tests for the 10 remaining Care Circle operations;
- **(c)** the 3 High dependency advisories, plus the state of DR-01…DR-12.

Every number below comes from an executed command whose log sits in
`docs/audit/evidence/care-circle-remaining-closure-2026-11-04/`. Where something
is *not* proven, it says so.

---

## 1. (b) Behavioural coverage for the 10 remaining operations — DONE

`test/care-circle-remaining-ops.e2e-spec.ts` — **19/19 tests, exit 0**
(real HTTP, real PostgreSQL, real JWT; env-gated on `RUN_CARE_CIRCLE_E2E=1` and a
`yara_care_test*` database, cleaning up its own fixtures).

| Operation | Positive | Negative | Cross-subject |
| --- | --- | --- | --- |
| `POST /routines` | owner creates (201, `owner_user_id` = the real account) + an `edit_routines` caregiver creates for the patient | view-only caregiver 403 · stranger 403 · revoked connection 403 — each followed by a **row-count assertion proving nothing was written** | caregiver of patient B cannot create inside patient A |
| `GET /routines/{id}` | owner 200 · `view_routines` caregiver 200 | another patient 404/403 · stranger 403 · consent withdrawn 403 | — |
| `GET /routines/today` | only the caller's own routines are returned | anonymous 401 | a second account never sees the first account's routines |
| `POST /routines/{routineId}/blocks` | owner adds a block | view-only caregiver denied **with zero rows added** | foreign routine id is not writable |
| `POST /blocks/{blockId}/items` | owner adds an item | unknown block → 404, view-only caregiver denied with no write | — |
| `GET /health/connector` | each account sees exactly its own connector | caregiver token 403 | two accounts are fully separated |
| `PATCH /health/connector` | owner updates its own connector | caregiver 403 | other account's connector unchanged |
| `DELETE /health/connector/{provider}` | owner removes **only its own** samples | caregiver 403 | the other account's samples survive |
| `GET /health/observations` | owner reads its own rows | caregiver 403 | no leakage between accounts |
| `POST /health/observations` | accepted with a valid `health_data` consent; the same `native_id` twice yields **exactly one** row | without a consent grant → **403 and zero rows written** | rows never appear under another account |

The deny-cases assert *state*, not just status codes: every refusal is followed by
a count query proving the refused write did not happen. No test was skipped,
mocked, weakened or removed to reach these numbers.

`docs/audit/care-circle-operation-inventory.csv`: **286 PASS / 88 OPEN**
(was 276 / 98). The remaining 88 are 83 content-platform operations, 3
measurement-catalog, 1 reference data, 1 analytics — outside the Care Circle
surface, listed operation by operation in the CSV.

---

## 2. (a) RLS for the patient record — `medication.patient_medications` (delivered), rest still OPEN

### What is now enforced

Migration `1799600000000-PatientMedicationRls.ts` (`FORCE ROW LEVEL SECURITY`),
applied to the test databases and **not** to any real database:

| Policy | Subject | Command |
| --- | --- | --- |
| `patient_medication_patient_all_v1` | the patient themself (`user_profiles.patients.user_id = actor`) | ALL |
| `patient_medication_caregiver_read_v1` | caregiver inside a **live** `caregiver` Connection **with a current `granted` consent (policy v1.1)** and a view/log permission in both the connection and the consent snapshot | SELECT |
| `patient_medication_caregiver_write_v1` | the same relationship, but only `edit_medications` / `manage_medication_plan` | ALL |
| `patient_medication_service_read_v1` | a **named** system context (`app.rls_service`) | SELECT only |

There is deliberately **no admin and no doctor branch**: both are product/security
decisions (DR-10, DR-13), so those reads fail closed and say so instead of
inventing an answer (§2.3).

### Proof (real PostgreSQL, `yara_runtime` = NOSUPERUSER / NOBYPASSRLS / owns nothing)

`test/rls-patient-medication.e2e-spec.ts` — **7/7 tests**; together with the
existing `test/rls-runtime-role.e2e-spec.ts` the restricted suite is **17/17**:

1. `relrowsecurity` **and** `relforcerowsecurity` are true; the four policies are
   installed; the connected role is neither superuser nor BYPASSRLS.
2. A patient sees their own medication rows only — the other patient's row is
   invisible in the same statement, and with no actor at all the result is 0 rows.
3. A write that claims another patient is rejected by the policy; a caregiver
   holding only view/log grants cannot insert; a named system context can read
   across patients but its `UPDATE` affects 0 rows and its `INSERT` raises
   `new row violates row-level security policy`; an unknown context name matches
   no policy (fail closed).
4. Caregiver visibility follows the **live** Connection: consent withdrawn → 0
   rows; consent restored → visible again; connection revoked → 0 rows.
5. Over HTTP: the caller's own list never contains the other patient's
   medication, and a foreign id yields 403/404.
6. A request that set an actor does not leave that actor on the pooled
   connection — the next statement without a fresh context returns 0 rows.

### Failure modes that were found and fixed (they would have been silent in production)

RLS turned "read the wrong connection" into "return an empty list", which is the
most dangerous possible failure for a clinical surface. Each site was repaired:

| Site | Before | After |
| --- | --- | --- |
| `report-access.service.ts` (intake history, adherence summary) | raw SQL on the pool | one actor-bound transaction, `applyActor` **first**, then the authorization lock, the read, and the audit row |
| `progress-aggregation` (export month picker) | raw SQL on the pool | `withActor`; a missing context now **throws** instead of silently dropping the medication months |
| `progress-medication-aggregation` (dose chart) | swallowed every error into `[]` | still degrades to empty for real data errors, but `RLS_CONTEXT*` errors are re-thrown |
| `admin-user-detail` (admin L2 section) | filtered to nothing under a non-owner role | read through the named `admin-health` context (SELECT only); a context failure is reported as `WITHHELD_CONTEXT_FAILURE`, never as "no medications"; the measurement section keeps its explicit `DENIED_BY_RLS` marker |
| `support-customer-context` | filtered to nothing | named `support-customer` context |
| `content-audience-subject` / `content-audience-estimate` (targeting engine) | filtered to nothing, so an audience would look empty | named `content-targeting` context; the estimate builder now takes its `QueryBuilder` from the **manager**, not the `DataSource`, so it cannot escape the transaction |
| `pharmacyDashboard` (refill center medication name) | `LEFT JOIN` would silently null the name | named `medication-worker` context |
| `doctorPatients` (L1 plan count) | would report **0 plans** for a patient on ten medications | fails closed: `total: null`, `policy: 'DENIED_BY_RLS'` when the policies are enforced and the actor cannot see the rows, `NOT_ENFORCED` when the connected role bypasses them (DR-13) |

The startup verifier (`RlsInitializerService`) now also requires the four
medication policies and `relrowsecurity` on `medication.patient_medications`, and
refuses to boot a non-owner role when either is missing. Two new unit tests pin
that (`medication policy missing` → boot fails; `medications_rls=false` → boot
fails).

### What is still OPEN

`medication.patient_medications` is **one** table. Still without RLS:
`medication_intake_logs`, `medication_adherence`, `medication_inventory`,
`symptom_logs`/items, `activity_logs`, `routine*`, `chat_messages`,
`health_observations`, `prescriptions` and the rest of the patient record. Their
authorization is enforced in the application layer (proven operation by operation
in §1 and in the route sweep), but database-level defence in depth does not cover
them yet. This is tracked as **OPEN — RLS rollout, phase 2** in the DoD, with the
same policy model ready to be applied table by table.

---

## 3. (c) Dependencies and decisions

### Dependency advisories — High cleared

| Package | Before | After | Why |
| --- | --- | --- | --- |
| `nodemailer` | 9.1.1 (high, 3 advisories: DNS-cache TLS servername reuse across transports, recipient-array depth DoS, comment-parsing envelope) | **10.3.1** | direct dependency upgrade; the transport wrapper only calls `createTransport`/`sendMail`, both unchanged |
| `multer` | 2.4.0 (high: DoS via pending `fileFilter` after teardown) | **2.5.0** via a pinned `overrides` entry | `@nestjs/platform-express@11.2.8` pins `multer: 2.4.0` exactly, so only an override can move it |
| `@nestjs/platform-express` | 11.2.8 (flagged *via* multer) | 11.2.8 | the advisory is the multer one; with multer 2.5.0 the finding is gone. A Nest 12 upgrade is a framework major and is **not** done here |

`npm audit` after the change: **high 0, critical 0** (low 3, moderate 37 — all
transitive with no fix available, e.g. `uuid` under `bull`).
`npm ci --dry-run` succeeds, and the full unit + e2e suites were re-run on the new
tree.

### Open decisions

DR-01 … DR-12 are unchanged and still require an external decision; nothing was
invented to close them. **DR-13 (new)** records the RLS read model for staff
roles (doctor / pharmacist / support / admin) that today either uses a named
system context or fails closed — see
`docs/security/care-circle-open-decisions.md`.

---

## 4. Gates (this run, all logs in the evidence folder)

| Gate | Result |
| --- | --- |
| `tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| Unit/integration, 4 shards | **1,629 passed / 16 skipped / 0 failed** (200 suites: 195 passed, 5 skipped) |
| e2e on a clean migrated database | **264 passed / 6 failed / 3 skipped** across 21 suites |
| e2e RLS under `yara_runtime` | **17/17** |
| e2e migration baseline on an empty database | **5/5** |
| `openapi:check` | 305 code paths / 305 spec paths, 0 undocumented, 0 mismatch |
| `npm audit` | high 0, critical 0 |

### The 6 e2e failures are pre-existing, and here is the proof

Both suites fail at `HEAD` as well, for reasons unrelated to this work:

- **`pharmacy-dashboard` (5).** The service and its controller (both at `HEAD`)
  deliberately removed the `customers` and `inventory` aggregates and the `days`
  query parameter — the controller docblock says exactly that. The e2e still
  asserts `body(res).customers` and `days=0 → 400`. The `customers` key does not
  exist anywhere in the service source, so the assertion cannot pass on any
  commit; `days=0` now returns 200 because the parameter no longer exists.
  *Status: pre-existing stale test, not fixed here because rewriting it means
  deciding what the pharmacy dashboard must return — a product decision, not a
  test fix.*
- **`doctor-messaging` (1).** Test 10 suspends a doctor and expects the old token
  to still verify and be denied with 404 by a live-status check. The token is now
  rejected at the guard with 401 (a strictly stronger denial introduced by the
  auth hardening). *Status: pre-existing stale expectation; the security outcome
  is stronger, but the "one audit row on denial" property is no longer exercised
  on that path — recorded as an open item rather than silently re-pinned.*

They are listed as **OPEN (pre-existing)** in the DoD so nothing is hidden under a
green headline.

---

## 5. Verdict

**`NOT_READY`** for production release — unchanged, but with less of it left.

Moved to PASS in this round: RLS on the first non-measurement patient table (with
proof under the real runtime role), behavioural coverage of the last 10 Care
Circle operations (inventory 286/88), High advisories cleared.

Still standing between the module and "ready": the RLS rollout for the remaining
patient tables (§2), 88 operations without operation-specific behavioural tests
(83 of them content platform), the stale-test and audit-row gaps in §4, MIG-01,
the pre-existing lint debt, and the external decisions DR-01…DR-13.
