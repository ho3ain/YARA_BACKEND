# Mission 3 — Offline, revocation, replay and idempotency (closure)

**Verdict: PASS.** A queued or replayed operation cannot execute on the strength of the authorization it had when it was queued; current authorization is re-evaluated at the server-side execution point, and the idempotency key space is per-actor.

Evidence:
`test/care-circle-revocation-sync.e2e-spec.ts` (43 tests) +
new `test/idempotency-contract.e2e-spec.ts` (4 tests) →
`docs/audit/evidence/care-circle-missions-2026-11-04/mission-3-idempotency-contract.log`.

## 1. What the system guarantees

| Property | Mechanism | Test that proves it |
| --- | --- | --- |
| Replay after revocation is denied | every write re-checks the live Connection + consent inside the same transaction (`PatientAccessService.lockCurrentCaregiverAccess` with `FOR UPDATE`) | "records the authenticated actor and rejects offline replay after revoke instead of replaying stale success" |
| Revoke racing a write | the write takes the relationship lock first; a revoke that commits first wins | "serializes an intake against a concurrent revoke that commits first", "serializes measurement sync against a revoke that commits first", "serializes task create retries by key…" |
| Permission reduction before replay | permissions are read from the live relationship, never from a snapshot taken at queue time | "does not authorize a permission newly added after the consent snapshot", "does not replay a mood/symptom write after the mood grant is withdrawn" |
| Consent withdrawal before replay | `relationship_consents` state is part of the execution-time check and of the RLS predicate | "rejects cross-subject activity plans and stale activity retries after consent withdrawal" |
| Stale revision / conflicting state | conditional transitions + row locks; conflicting complete/cancel is serialized | "serializes conflicting task complete/cancel transitions" |
| Inventory retries do not double-move stock | ledger + reminder + audit commit atomically under the same lock | "revalidates inventory event retries under revoke and atomically commits ledger, reminder and audit" |
| Crash between mutation and audit | mutation, idempotency record and audit share one transaction → all or nothing | "rolls back a treatment write and its idempotency record if its audit insert fails" (and three sibling rollback tests) |
| Duplicate key, different payload | fingerprint bound to the payload; mismatch → 409, never an overwrite | "serializes task create retries by key and refuses changed payloads and revoked replays" + new "refuses the same key with a different payload instead of overwriting" |
| Cross-user key collision | key is derived from `sha256(actor, endpoint, key)`, so two actors using the same literal key never collide or read each other's replay slot | new "never lets two actors collide on the same literal key" |
| Concurrent duplicates | unique primary key + transactional insert, loser re-reads the winner | new "produces exactly one row for concurrent duplicates of one key"; "creates a measurement plan, reminder, occurrences and audit exactly once for concurrent keyed retries" |

## 2. Key-space and retention contract

* **Derivation**: `sha256(JSON.stringify([actorUserId, canonicalEndpoint, rawKey]))`.
  The raw key never appears in the table, two users cannot alias each other, and
  the same key on a different endpoint is a different slot.
* **Payload binding**: a stored `endpoint` fingerprint (endpoint + canonical
  payload hash) is compared on replay; a mismatch is `409 Conflict`.
* **Response snapshot**: only non-sensitive identifiers (e.g. `{record_id}`) are
  stored, never the medical payload. The replay path re-reads the domain row
  **through the caller's authorization and RLS context**, so a snapshot can never
  hand a caller data they would not be allowed to fetch now.
* **Retention**: keys are kept indefinitely today (`api_idempotency_keys.created_at`
  is recorded, no expiry job). That is a storage-growth concern, not a security
  one, and a retention window is an external decision (same family as DR-03);
  it is listed in `care-circle-open-decisions.md` rather than invented here.
* **Key rotation/recovery**: keys are client-generated and single-purpose; a
  client that loses its key may re-issue the mutation with a new key, which is the
  documented at-least-once path — not silently deduplicated.

## 3. Delivery semantics (hand-off to Mission 5)

Idempotency is a **server-side, internal** guarantee. It never implies exactly-once
*external* delivery: the notification Outbox retries at-least-once and records an
explicit `UNKNOWN` outcome when the provider result is not persisted. This is
tested in `test/notification-delivery-truth.e2e-spec.ts` and documented in
`docs/security/care-circle-offline-security.md`.

## 4. Acceptance gate

| Criterion | Result |
| --- | --- |
| No queued/replayed operation executes solely because it was once authorized | PASS (revocation, withdrawal, permission reduction, expiry all re-checked at execution) |
| Current authorization checked at the actual execution point | PASS (`lockCurrentCaregiverAccess` inside the mutation transaction) |
| Idempotency scope/uniqueness defined and enforced | PASS (actor+endpoint+key hash, unique PK) |
| Cross-user key collision impossible | PASS (new test) |
| Concurrent duplicates safe | PASS (new test + plan/task retry tests) |
| Retention/expiry defined | OPEN — decision item, no expiry job today (storage only) |
| External delivery never claimed as exactly-once | PASS (Mission 5 evidence) |
