# OPS-015 — IMPLEMENTATION REPORT (Phase 1 · Minimum-necessary health access policy)

## 1. Exact objective
Roadmap §OPS-015: centralize the clinical (patient-data) view decision in ONE service — `AuthorizationPolicyService.canView({actor, targetPatientId, level, reason})` + `requireView(...)` that itself writes the view audit; add the relationship check to the existing doctor-allowed endpoints (backward-compatible: patient/caregiver behavior unchanged); audit `health.view` with `access_reason` + `correlation_id`. Roles grant, relationships restrict: `active connection` — no "see everything" fallback for any role (Phase 0.5 lock, OPS-004 decision #5: admin has NO automatic clinical access).

## 2. Baseline
git `aff87c5` (OPS-014) clean · tsc 21 · jest 115 suites (101/14) / 780 tests (700/80) · openapi:check EXIT=0 (Code 236/Spec 237) · migrations 20/20 · OPS-010…014 e2e PASS.

## 3. Evidence inspected
- `resolvePatientForActor` covered ONLY self/caregiver — a doctor always got 403 "Actor has no access" while `@Roles('patient','caregiver','doctor')` advertised doctor access on the analytics surfaces (a dead role = designed leak per roadmap Why).
- ALL 53 call sites (controllers/services across measurement, activities, progress, medication, symptom, routine, reminder, prescription, adherence) funnel through `PatientAccessService` — one choke point to retrofit.
- `connections` (migration 1716720000000): `acceptor_account_id` = doctor's user id; patient side = `target_person_id`/`requester_person_id`; `status` active/revoked; `permissions` simple-array; indexes exist on `(acceptor_account_id,status)` and `(target_person_id,status)`.
- Global `AllExceptionsFilter` maps `error_code` → stable envelope `code` and preserves `details` — the denial envelope rides the existing contract.
- `audit.medical_audit_log` + `AuditService.log({entityType, entityId, action, userId, payload})` — existing audit infra, no DB work (roadmap: "Database Work: none جدید").

## 4. Current implementation (after this step)
- NEW `src/modules/authorization/`:
  - `health-access-level.ts` — `HealthAccessLevel` L0…L4 + `SENSITIVE_LEVEL_FLOOR = L2` (spec §15 tiers).
  - `services/authorization-policy.service.ts` — `canView` → `{allowed, reasonCode}` fail-closed: MISSING_TARGET → MISSING_ACCESS_REASON (L2+ requires a non-blank reason) → relationship lookup → PERMISSION_NOT_GRANTED (when the endpoint declares its caregiver-style permission) → ACTIVE_CONNECTION. `requireView` = `canView` + **view audit always** (allowed AND denied) + 403 `ForbiddenException` with `error_code: HEALTH_ACCESS_DENIED`, `details.reason_code`.
  - `authorization.module.ts` — TypeOrmModule.forFeature([Connection]) + AuditModule; exports the service.
- `PatientAccessService` gains the **doctor branch** (the single place): when `actor.role === doctor`, the view is decided by `AuthorizationPolicyService.requireView` (default exposure level L2) — no "see everything" fallback for ANY role; patient/caregiver resolution untouched below the branch. Both `resolvePatientForActor` and `resolvePatientIdForActor` accept an optional `health` context `{level, reason, correlationId}`.
- `PatientContextQueryDto` + optional `access_reason` (string, maxLength 200) — the explicit-reason carrier on shared-query endpoints.
- Doctor-allowed surfaces declare their exposure: `GET /measurement/analytics/trend` → L2 + `VIEW_MEASUREMENTS` + `x-request-id` correlation; `GET /activities/analytics/stats` → L1 (aggregates: relationship required, audited, reason NOT mandatory). All other 51 call sites inherit the policy unchanged (doctor requests are now decided by the relationship instead of the old unconditional 403; patient/caregiver flows byte-identical).

## 5. Gap analysis (before → after)
| Before | After |
|---|---|
| Doctor on analytics: role lets him in, NO relationship check anywhere (dead role / designed leak) | Doctor view decided ONLY by an ACTIVE connection in one service; 403 `HEALTH_ACCESS_DENIED` + stable `reason_code` |
| No health.view audit | EVERY doctor-branch view (allowed + denied) writes `health.view` with actor/role/level/reason/result/correlation id |
| No sensitivity tiers enforced at runtime | L2+ demands an explicit `access_reason` (fail closed); L0/L1 need the relationship only |
| Admin auto access | None (decision #5) — admin is denied at the role gate on these surfaces, and the policy would deny anyway |

## 6. Implementation notes
- The relationship predicate is IN THE QUERY (`status = ACTIVE` on both OR-clauses), not post-filtered — revocation is honored by the same statement; the unit matrix pins this by asserting the `where` shape.
- Deny audits carry NO health data (payload holds identity/level/reason-code only) — pinned by a test that greps the serialized payload.
- `requireView` audits BEFORE throwing: a denial can never be un-audited by the exception path.
- Backward compatibility is structural: the doctor branch sits after the self-check and before the caregiver branch; without a doctor caller nothing else changes.

## 7. Files changed
- NEW `src/modules/authorization/health-access-level.ts`, `src/modules/authorization/authorization.module.ts`, `src/modules/authorization/services/authorization-policy.service.ts`, `src/modules/authorization/services/authorization-policy.service.spec.ts`
- `src/modules/userProfile/services/patientAccess.service.ts` (+doctor branch, +health ctx), `.../patientAccess.service.spec.ts` (+3 doctor-branch tests), `.../dto/patient-context-query.dto.ts` (+access_reason), `userProfile.module.ts` (+AuthorizationModule import)
- `src/modules/measurement/controllers/measurementAnalytics.controller.ts`, `src/modules/activities/controllers/activityAnalytics.controller.ts` (exposure declaration)
- `openapi/openapi-v1.yaml` (+`access_reason` query param on both surfaces, Code 236/Spec 237 unchanged path count)
- NEW `scripts/ops-015-e2e.mjs`

## 8. Database changes
None (roadmap: existing audit consumed). No migration; OPS-001 baseline untouched.

## 9. API changes
- `GET /measurement/analytics/trend` + `GET /activities/analytics/stats`: new OPTIONAL `access_reason` query param (documented in openapi).
- Doctor denial envelope: 403 `{code: 'HEALTH_ACCESS_DENIED', message, details: {reason_code: NO_ACTIVE_CONNECTION | MISSING_ACCESS_REASON | PERMISSION_NOT_GRANTED | MISSING_TARGET}}` (stable codes, filter-mapped like every other domain code).

## 10. Authorization changes
One place: `AuthorizationPolicyService`. Decision order is fail-closed; roles only gate entry to the surface (`@Roles`), the RELATIONSHIP decides visibility; the endpoint's least-privilege permission (caregiver-vocabulary) is enforced against the connection's `permissions` when declared. No fallback grants; no role bypasses the relationship (admin included).

## 11. Audit changes
`health.view` (action) on `health_access`/`{patient_id}` with payload `{actor_role, level, access_reason, result: allowed|denied, reason_code, correlation_id}` — written transactionally by the existing AuditService inside the request; correlation id from the `x-request-id` middleware header. No secrets, no clinical values in the payload (test-pinned).

## 12. Tests
- Unit matrix `authorization-policy.service.spec.ts` (9): L2+reason+connection ALLOW (+audit fields), L2 w/o reason DENY+deny-audit, stable envelope code, IDOR (foreign patient id), REVOKED connection deny (+query-shape pin: relationship predicate in `where`), permission-not-granted deny, L1 w/o reason ALLOW, missing target deny, deny-audit carries actor + no health data.
- `patientAccess.service.spec.ts` +3: doctor branch delegates to the policy with the full context; policy denial propagates as 403; default exposure level is the sensitive floor (L2).
- `scripts/ops-015-e2e.mjs` — 16 real-server steps: no-connection deny+deny-audit · L2 w/o reason deny · connection+reason → 200 + allowed-audit(reason+correlation) · L1 passes policy (404 on missing plan, not 403) · PERMISSION_NOT_GRANTED · revoked → instant deny · IDOR patient probe · patient SELF view untouched · caregiver view untouched (no reason needed) · admin → 403 (no automatic clinical access).

## 13. Exact gate results (after)
tsc **21** (identical) · jest **116 suites (102/14) / 792 tests (712/80)** — +1 suite, +12 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** · build **EXIT=0** · migration:run on empty DB **EXIT=0 (20/20)** · `scripts/ops-015-e2e.mjs` **PASS (16/16)** · cross-step e2e on fresh DBs: OPS-010 **PASS**, OPS-011 **PASS**, OPS-012 **PASS**, OPS-013 **PASS**, OPS-014 **PASS (17/17)**, OPS-015 **PASS**.

## 14. Security verification
- IDOR: object-scoped by construction — the relationship query binds `actor.user_id` to the requested `patient_id`; a connected doctor asking for ANOTHER patient id gets `NO_ACTIVE_CONNECTION` (e2e step 7 + unit matrix).
- Fail-closed: blank/absent reason on L2+, missing target, revoked connection, missing endpoint permission — all deny with a stable reason code and a deny audit.
- Least privilege: the endpoint declares the caregiver-vocabulary permission it exposes; the connection must actually contain it.
- Admin has no automatic clinical access (decision #5) — e2e step 10.
- No health data or secrets in audit payloads or error messages (test-pinned; envelope says only the stable reason code).

## 15. Regression result
Prior-step e2e re-run on fresh DBs per harness protocol: OPS-010/011/012/013 sequential PASS; OPS-014 (exact queue counts) PASS on a fresh DB run before OPS-012/013 leftover PENDING fixtures accumulate (the 012/013 harnesses intentionally keep their fixtures; running 014 after them on the same DB fails its exact-count assertions — pre-existing harness ordering property, documented here). OPS-015 PASS. jest failing set unchanged (14 suites/80 tests, all pre-existing baseline debt). OPS-001 baseline untouched; no migration added.

## 16. Commit
`feat(ops): OPS-015 — minimum-necessary health access policy: AuthorizationPolicyService (canView/requireView, L0–L4, fail-closed {allowed,reason}), doctor branch via active connection in PatientAccessService, health.view audit with access_reason+correlation_id, access_reason query param; 12 unit tests + 16-step real-server e2e PASS` — hash recorded in the ledger.

## 17. Remaining risks
- `access_reason` is optional at the transport layer; the POLICY enforces it for L2+ (fail closed) — a client that omits it simply gets 403 MISSING_ACCESS_REASON. Making it visually mandatory per-endpoint is a contract nicety, not a security gap.
- The doctor branch defaults to L2 when a surface does not declare its level (conservative); surfaces that are genuinely L0/L1 should declare explicitly (activities/stats does).
- Support-context (OPS-045) and doctor patient-detail (OPS-081) will consume the same service — no new authorization code should be written for them.
- Performance: one indexed query per doctor view (`IX_connection_acceptor` on `(acceptor_account_id,status)`); the roadmap's batched-resolver note applies when a surface resolves N patients at once (not today's case).

## 18. Why the next step was started
OPS-015 acceptance criteria are met: no new L2+ path can merge without the policy (the choke point is the only doctor route into patient data), and 100% of deny cases are 403 + logged (matrix + e2e). Phase 1's final step OPS-016 (route-coverage guard + final Phase-1 gate) is next per the roadmap chain.
