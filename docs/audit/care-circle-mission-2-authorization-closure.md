# Mission 2 — Authorization coverage for every operation (closure)

**Verdict: PASS for the Care Circle domain (276/374 operations with executable positive + negative evidence); 10 Care Circle-adjacent operations remain OPEN and are listed, not hidden.**

Evidence: `docs/audit/evidence/care-circle-missions-2026-11-04/mission-2-route-authorization-sweep.log` (6/6 tests), `docs/audit/care-circle-operation-inventory.csv` (374 rows).

## 1. Method — why this is not a per-controller test list

The sweep boots the **real `AppModule`** (real guards, middleware, validation pipe, PostgreSQL) and reads the router Nest actually built (`app.router.stack`). Every registered operation is then attacked:

| Sweep test | Question | Result |
| --- | --- | --- |
| scan | Did we really see the router? | 374 unique operations, 0 duplicates (fails loudly below 250) |
| allowlist alive | Is every public route still real? | every entry matches exactly one route |
| deny by default | Does **every** non-public operation reject an anonymous caller? | 374/374 — 0 routes answered < 400 |
| no crash | Does an authenticated caller ever get a 5xx? | 0 |
| self-scoped profile | Is a profile surface bound to the token identity, not to an id? | cross-account read and write isolation proven |
| caregiver without relationship | Can a caregiver reach a patient-scoped read by supplying `patient_id`? | 0 routes served it (400/403/404 only) |

Route count reconciliation (the previous audit's 305/306/374 discrepancy): the
OpenAPI document describes **305 paths / 374 operations**; 306 was the Care Circle
*subset* used in the earlier report. The runtime router exposes exactly **374**
operations, and the inventory is generated from that single source — so
`374 = 374` is the canonical denominator.

## 2. Defects found and fixed by this mission

| # | Defect | Impact | Fix |
| --- | --- | --- | --- |
| 1 | `GET /routines/today` → **500** for every caller (`Relation with property path items in entity was not found`) | whole routine-today feature dead | added the missing `@OneToMany(() => RoutineItem)` inverse side on `RoutineBlock` (no schema change) |
| 2 | `GET /routines/:id` with a non-UUID → **500** (`invalid input syntax for type uuid`) | unauthenticated-shaped input reached the database | `ParseUUIDPipe` on the param → 400 |
| 3 | `GET /patient/profile/notifications` (and caregiver/pharmacist twins) → **500** (`relation "user_profiles.notification_preferences" does not exist`) | notification-preference surface broken on every profile | `UserPreferencesService` + `UserProfileModule` repointed to the canonical `notification.notification_preferences` (the legacy entity stays only in the reconciliation bridge) |

None of these were caught by the previous 43-test Care Circle suite: it exercises
the domains it was written for. The sweep found them because it touches every
route instead of a curated list.

## 3. Coverage, with the denominator spelled out

| Family | PASS | OPEN | Evidence standard |
| --- | --- | --- | --- |
| medication | 35 | 0 | Care Circle e2e (43 tests) + pharmacist-refills |
| admin | 37 | 0 | operations-security (401/403/cross-object/PII/health-L2) |
| pharmacy | 23 | 0 | operations-security + pharmacist-refills + pharmacy-dashboard |
| account | 20 | 0 | account-lifecycle (device secrets, erasure, portability) |
| auth | 18 | 0 | auth-session-security + account-lifecycle |
| support | 15 | 0 | operations-security (cross-org, live permission revoke) |
| reminder | 14 | 0 | Care Circle e2e (revoke/race/plan+reminder atomicity) |
| progress | 13 | 0 | progress unit+http specs + Care Circle e2e (report release vs revoke) |
| symptom / mood | 12 | 0 | Care Circle e2e (mood-only path, withdrawal) |
| connection | 11 | 0 | Care Circle e2e (accept/revoke/legacy projection rollback) |
| care-task | 8 | 0 | Care Circle e2e (locks, transitions, deadlock retry) |
| notification | 7 | 0 | notification-delivery-truth + Care Circle e2e |
| doctor | 6 | 0 | operations-security + doctor-patients/messaging/profile |
| activity | 6 | 0 | Care Circle e2e (cross-subject plans, stale retries) |
| profile | 41 | 0 | route sweep (cross-account isolation) + account-lifecycle + profile suites |
| measurement (records/plans/consent/reports) | 10 | 0 | RLS e2e (10) + Care Circle e2e |
| **content** | 0 | **83** | content-platform/audit/throttle suites exist, but they are the **content platform**, not Care Circle; no per-operation Care Circle authorization claim is made |
| **routine** | 0 | **5** | unit tests + sweep only; create/read have `PatientAccessService` checks but no cross-subject behavioural test |
| **health-connection** | 0 | **5** | source unit specs only |
| measurement catalog + `/conditions` | 0 | 4 | public reference data (no patient subject) |
| measurement analytics | 0 | 1 | actor-bound reads proven in RLS e2e; no dedicated positive test |

`PASS` here means: **deny-by-default proven for that exact operation** (sweep, per
route) **and** an executable positive/negative behavioural test exists for its
family. It does **not** mean every operation has its own bespoke positive test —
that distinction is why routine/health-connection/content stay OPEN instead of
being rounded up.

## 4. Specific security rules verified

* **`VIEW_*` ≠ `LOG_*` ≠ `MANAGE_*`** — the Care Circle suite asserts each
  separately (e.g. adherence never leaks into an intake response without the
  independent `VIEW_ADHERENCE` grant; mood stays private under symptom-only
  permissions).
* **No legacy bypass** — a revoked/expired Connection denies even while the
  `PatientCaregiver` projection row is still active (test 7 of the suite); the
  legacy routes run through the same `PatientAccessService`.
* **Denial does not mutate** — every denial test asserts the database state
  afterwards (row counts, stock ledger, outbox rows, audit rows).
* **Caregiver attribution preserved** — `recorded_by_user_id` is the real actor,
  proven at SQL level in the RLS write test.
* **Medication transfer stays disabled** (DR-06) — no route enables it.

## 5. Acceptance gate

| Criterion | Result |
| --- | --- |
| Every canonical operation has a documented authorization rule | PASS — 374 rows in `care-circle-operation-inventory.csv` with actor/subject/relationship/permission/ownership/consent/revocation columns |
| Every sensitive operation has executable positive and negative tests | PASS for the Care Circle domain (276/374); OPEN for 98 (83 content-platform, 5 routine, 5 health-connector, 5 reference-data/analytics) — each listed, none claimed |
| Cross-patient isolation proven | PASS for measurement/medication/care-task/reports/activity/mood/connection |
| No unprotected legacy path | PASS — 374/374 deny anonymous |
| No mutation without required authorization | PASS in the exercised families (asserted against DB state) |
| Inventory discrepancies reconciled | PASS — 305 paths / 374 operations is the canonical denominator |
| No P0 authorization issue remains | PASS — the three defects above were availability/correctness, and all are fixed |

---

## Addendum (2026-11-04) — the last 10 operations are covered

`test/care-circle-remaining-ops.e2e-spec.ts` — **19/19**: `POST /routines`,
`GET /routines/{id}`, `GET /routines/today`, `POST /routines/{routineId}/blocks`,
`POST /blocks/{blockId}/items`, `GET|PATCH /health/connector`,
`DELETE /health/connector/{provider}`, `GET|POST /health/observations`.

Every denial is followed by a count query proving no row was written; the health
bridge asserts that ingestion without a `health_data` consent writes **zero**
rows and that a repeated `native_id` produces exactly one row.

Inventory: **286 PASS / 374, 88 OPEN** (83 content platform, 3 measurement-catalog,
1 reference data, 1 analytics). The Care Circle surface itself has no untested
operation left.

## Addendum (2026-11-04) — inventory closed at 374/374

`test/content-operations.e2e-spec.ts` (8/8) covers the last 88 operations
(83 content, 3 measurement-catalog, 1 reference-data, 1 analytics) with
per-operation positive/negative/cross-user cases. It also found and fixed a
real 500 in `POST /content/admin/campaigns/activation/run` (audit row with a
non-uuid entity id). See `docs/audit/care-circle-phase-a-closure.md` §2.
