# Mission 6 — Legacy, CareTask, Consent and medication history (closure)

**Verdict: PASS for the approved behaviour; DR-04/DR-05/DR-06 remain
`BLOCKED_EXTERNAL_DECISION` and the corresponding features stay disabled or
unmerged rather than guessed.**

## 1. Legacy reconciliation

| Consumer | Status | Evidence |
| --- | --- | --- |
| `Connection` (canonical relationship) | authoritative — every Care Circle decision reads it live | Care Circle e2e (accept/revoke/expiry) |
| `PatientCaregiver` projection | compatibility only; **cannot grant access** | "rejects revoked and expired Connections even while the legacy row is active" |
| Legacy invitation / relationship routes | routed through the same `PatientAccessService` | "uses real profile IDs on generic caregiver requests and keeps consent, update, revoke and audit scoped" |
| Legacy projection writes | transactional with the canonical action; a failure rolls both back | "rolls back Connection and audit when a legacy projection write fails" |
| Legacy consent on revocation | withdrawing the canonical consent also withdraws the legacy projection | "withdraws consent on legacy-route revocation and requires fresh consent for a new relationship" |
| Legacy notification preferences table | **removed from runtime in this mission** — it did not exist in the migrated schema and every profile surface answered 500 (defect #3 in Mission 2). Only the reconciliation bridge still references it | `docs/audit/care-circle-mission-2-authorization-closure.md` |
| Duplicate / orphan / conflicting relationships (DR-04) | **not auto-merged**; the API can report them, but no deterministic merge policy is invented | `care-circle-open-decisions.md` |

The legacy migration e2e (`test/care-circle-legacy-migration.e2e-spec.ts`, 3
tests) still requires the documented revert order (RLS → refresh-token hash →
consent), which is MIG-01: `down` of the consent migration drops tables that the
RLS policies still depend on. That ordering is documented in
`docs/security/care-circle-migration-safety.md`; it is a migration-ergonomics
defect, not a runtime risk.

## 2. CareTask

| Capability | Verified by |
| --- | --- |
| create / read / list with live relationship lock | "locks task list and detail against a revoke that wins before the read" |
| assign / reassign concurrently (opposite assignments) | "permits concurrent opposite task assignments with live relationship checks" |
| complete / cancel transitions serialized | "serializes conflicting task complete/cancel transitions" |
| patient confirmation is really the patient | "requires actual patient confirmation and invalidates it when the task changes" |
| duplicate submission / keyed retries | "serializes task create retries by key and refuses changed payloads and revoked replays"; "deduplicates every keyed task mutation, encrypts snapshots and reauthorizes replay" |
| crash safety (audit failure) | "rolls back a keyed task mutation and retry key when its audit insert fails" |
| deadlock retry without duplication | "retries a real PostgreSQL deadlock without duplicating task updates or audit" |
| lifecycle states | `pending → accepted → in_progress → completed`, plus `cancelled`/`expired` (`CareTaskStatus`); transition validation is server-side |

CareTask remains a **separate domain** from reminder occurrences (no shared
entity, no shared lifecycle).

**DR-05 (`BLOCKED_EXTERNAL_DECISION`)** — non-caregiver roles (e.g. a pharmacist
or doctor acting on a task) are **not** granted CareTask privileges; no
permission was invented for them.

## 3. Consent

| Requirement | Evidence |
| --- | --- |
| bound to the relationship (`relationship_id`), subject and actor user | Care Circle e2e: "permits only the subject to grant/withdraw, checks version and scope, and isolates two caregivers" |
| policy version recorded; unknown version refused | account-lifecycle: "records a consent decision with its version, source and time…", "refuses to record consent about a policy version the reader was not shown" |
| withdrawal is immediate and irreversible without a new explicit consent | "withdraws consent on legacy-route revocation and requires fresh consent for a new relationship" |
| a permission added after the snapshot is not silently granted | "does not authorize a permission newly added after the consent snapshot" |
| consent text / policy version approval | **DR-02 `BLOCKED_EXTERNAL_DECISION`** — the backend stores and enforces versions; it does not author legal text |
| guardian / no-account patient | **DR-01 `BLOCKED_EXTERNAL_DECISION`** — no path models a legal representative |

## 4. Medication history and transfer

* **DR-06 transfer with full history stays disabled.** There is no transfer route
  or service in `src/modules/medication` (`grep -i transfer` → no runtime hits), so
  there is nothing to mis-authorize. Historical records keep their original
  patient ownership and attribution.
* **Drug appearance** is persisted and validated at the database level:
  `patient_medications.appearance_icon` / `appearance_color` with `CHECK`
  constraints generated from the shared contract
  (`src/modules/medication/contracts/medication-appearance.contract.ts`, 56 icons /
  22 colours), written on create and update, and selected on read
  (`patientMedication.service.ts` lines 287/381/441). Because it lives on the
  `patient_medications` row, **every authorized retrieval path — patient or
  consented caregiver — returns the same stored appearance**; there is no second
  copy to drift. Migration specs: `medicationAppearance.postgres.spec.ts`,
  `medicationAppearanceChoices.postgres.spec.ts`.
* Applying appearance to a *transfer* between accounts is part of DR-06 and stays
  blocked with it.

## 5. Acceptance gate

| Criterion | Result |
| --- | --- |
| All legacy consumers inventoried and safely reconciled | PASS for runtime consumers; DR-04 merge policy blocked |
| CareTask complete for approved roles | PASS (8 e2e tests + lifecycle/transition rules) |
| Consent lifecycle consistent and tested | PASS |
| No unsafe medication transfer enabled | PASS (absent by construction) |
| Drug appearance consistent across authorized paths | PASS (single stored source of truth) |
| DR-01/02/04/05/06 | `BLOCKED_EXTERNAL_DECISION`, features disabled or absent |
