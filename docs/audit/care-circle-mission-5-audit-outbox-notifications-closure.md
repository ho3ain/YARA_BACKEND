# Mission 5 — Audit, Outbox and the Yara-owned notification engine (closure)

**Verdict: PASS for the internal engine, audit and privacy boundaries; `BLOCKED_EXTERNAL_PROVIDER` for real Push/SMS/SMTP delivery; follow-up remains `BLOCKED_EXTERNAL_DECISION`.**

## 1. Audit

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| Sensitive mutations audited in the same transaction | `AuditService.log({ entityManager })` inside the domain transaction | Care Circle e2e rollback tests: "rolls back intake, audit and idempotency when the adherence projection cannot be stored", "rolls back a treatment write and its idempotency record if its audit insert fails", "rolls back Connection acceptance and request consumption if lifecycle audit fails" |
| Denials are audited | `PatientAccessService` writes `caregiver.access_denied` on refusal | Care Circle e2e asserts **exactly one** denial row (`performed_by`, `action='caregiver.access_denied'`); operations-security asserts exactly one denial row for support cross-org |
| Actor / subject / action / target / outcome / correlation | `medical_audit_log` columns: entity type + id, action, `performed_by`, `payload` JSONB, `correlation_id`, IP, user agent | entity definition `src/entities/audit/medical-audit-log.entity.ts` |
| No unnecessary medical content in audit | audit payloads carry identifiers and decisions (e.g. `patient_id`, `measurement_definition_id`), not clinical values; the notification privacy spec asserts external payloads never contain medication names | `notificationPrivacy.foundation.spec.ts`, Care Circle e2e "sends a neutral provider payload" |
| Audit cannot be edited by the API | no update/delete route for audit rows; the sweep shows only read surfaces under admin permissions | route sweep (374 ops) |
| Retention / legal hold | **DR-03 unresolved** → conservative technical default (rows kept indefinitely, no purge job) | `docs/security/care-circle-audit-policy.md` |

## 2. Notification engine (Yara-owned, provider-independent)

| Capability | Implementation | Test |
| --- | --- | --- |
| Notification records + in-app inbox + read state | `notification.notifications`, `Notification` entity | Care Circle e2e (in-app visibility after permission removal) |
| Preferences | canonical `notification.notification_preferences` (the legacy table is gone; see Mission 2 defect #3) | profile isolation test + notification privacy spec |
| Outbox + delivery attempts | `notification_attempts` with claim token, `claim_expires_at`, terminal statuses (`PROVIDER_ACCEPTED`, `DELIVERED`, `REJECTED`, `FAILED`, `DEAD_LETTERED`) | `notificationClaim.foundation.spec.ts`, `notificationDeliveryTruth` e2e |
| Lease expiry / worker restart | stale `CLAIMED` attempts are released by `NotificationCronService.recoverStuck()` | `notificationCron.service.spec.ts` |
| Unknown outcome | `UNKNOWN` is never recorded as accepted; the attempt stores the truthful failure | `notificationDeliveryTruth`: "PUSH with an active device but no provider integration: FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED/DELIVERED)" |
| Deduplication | dispatch reuses an existing attempt instead of duplicating | "dispatch is idempotent: the existing attempt is reused, never duplicated" |
| Authorization re-check before dispatch | recipient relationship/consent re-validated at dispatch time; a revoked recipient is recorded as rejected | Care Circle e2e: "revalidates queued external notifications at dispatch and records a truthful rejection after revoke" |
| Privacy of external payloads | neutral payload (no medication names / clinical detail) | "sends a neutral provider payload and records failure, never fake success, without a push provider" |
| Local notifications | **APP responsibility**, explicitly not claimed here | — |

### Delivery guarantee (stated, not implied)

The engine provides **at-least-once internal dispatch** with a truthful terminal
state per attempt. It does **not** claim exactly-once external delivery: after a
provider accepts a message the process can still die before persisting the
result, and the attempt then resolves to `UNKNOWN`/retry rather than a fabricated
success. This is the documented, tested contract
(`docs/security/care-circle-offline-security.md`).

## 3. Follow-up

`RECEIVE_FOLLOW_UP` exists as a permission, but no product workflow is frozen for
what a "follow-up" is (schedule? message? task?). Implementing one would invent
product semantics, so the capability stays **`BLOCKED_EXTERNAL_DECISION`**: the
permission can be granted and is carried in consent snapshots, but no route
executes a follow-up on its behalf.

## 4. Acceptance gate

| Criterion | Result |
| --- | --- |
| Required audit events implemented and tested | PASS |
| Denial audit verified at the authorization boundary | PASS (exactly one row, no data leak) |
| Outbox recovery / failure handling proven | PASS (claim expiry, stale release, dead letter, dedupe) |
| Notification authorization re-checked before dispatch | PASS |
| Provider-independent engine works without credentials | PASS (logging/no-provider paths produce honest failures) |
| Real Push/SMS/SMTP delivery | `BLOCKED_EXTERNAL_PROVIDER` (DR-07) — by design, not a defect |
| Follow-up | `BLOCKED_EXTERNAL_DECISION` | 
| Audit retention policy | `BLOCKED_EXTERNAL_DECISION` (DR-03), neutral default in force |
