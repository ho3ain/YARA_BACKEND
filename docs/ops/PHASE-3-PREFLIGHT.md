# PHASE-3 PREFLIGHT REPORT (STEP 0 — OPS-030…034)

Inspected before any code change. Everything below was verified in the repo/DB on 2026-09-10; nothing is assumed from docs.

## Actual relevant entities (verified in DB at 20 migrations + entity files)

| Area | Entity / table | Key facts for Phase 3 |
|---|---|---|
| Accounts | `auth.users` | `user_id`, `email` (nullable, UNIQUE idx), `phone_number` (UNIQUE idx), `role` (admin/caregiver/doctor/patient/pharmacist/support), `status` varchar default `active` (settable: `active`/`suspended`), `created_at`, `last_login`, `invited_by`, `must_change_password`. NO index on `created_at` or `(role,status)`. |
| Content | `content.content_article` | `status` enum `DRAFT/READY_FOR_REVIEW/APPROVED/SCHEDULED/PUBLISHED/ARCHIVED` (real lifecycle, ContentArticleService guards). |
| Refills | `pharmacy.refill_requests` | `status` ∈ `PENDING/APPROVED/REJECTED/FULFILLED`, `@Index(status)` exists, partial UNIQUE on `PENDING`. |
| Pharmacies | `pharmacy.pharmacies` | `is_active` boolean (REAL field → "active pharmacies" needs no invented semantics), `verification_status` default `PENDING` (+`verified_at/by/note` from OPS-014), `organization_id` nullable, `owner_pharmacist_id`, UNIQUE `license_number`. |
| Doctors | `user_profiles.doctors` (OPS-013 EXISTS) | UNIQUE `user_id`, `verification_status` (indexed), names, `license_number`. Doctor KPI is therefore ALLOWED (no fabrication). |
| Organizations | `organization.organization` (+`organization_member`, `organization_unit`) | OPS-012 foundation. |
| Audit | `audit.medical_audit_log` | columns: `id, entity_type(idx), entity_id(idx), action, performed_by(idx), payload jsonb, created_at (NO index)`. **No `organization_id`, `correlation_id`, `result`, `ip` columns** — `correlation_id` currently lives inside payload only. AuditService = single `log({entityType, entityId, action, userId, payload})`. |
| Health domains (OPS-032 sections) | `medication.patient_medication(s)`, `medication_adherence`, `medication_intake_log`, `measurement.plan(s)/record(s)`, `prescription.prescription(s)`, `consent` grants (migration 1789000000002), reminder-core | patient-scoped, owner-scoped services exist. |
| Erasure | `accountErase.service` | HARD-DELETEs `auth.users` row + all owned rows; writes `account.data_erased` audit row that SURVIVES the user row → truthful 404 (never existed) vs 410 (erased, proven by surviving audit row) is implementable without inventing a status. |

## Actual relevant services / guards

- `PermissionsService.loadForUser(userId)` — live, fail-closed, revocation = next-request effect. `PermissionGuard` + `@Permissions('code',...)` = ALL-required.
- `RolesGuard` + `@Roles(...)` exist. **OPS-011/OPS-016 locked convention: admin surfaces are gated by PERMISSION ONLY** (`admin/users` controller docblock: "Since OPS-011 the gate is the permission, not the role … RolesGuard no longer fronts this controller"; route-coverage arch test enforces permission namespaces).
- `AuthorizationPolicyService.requireView` (OPS-015): L2+ requires `access_reason`; **NO admin bypass — a signed OPS-004 decision ("no see-everything for admin")**; allowed only with an ACTIVE connection to the patient. Every decision (allow/deny) writes `health.view` audit with actor/level/reason/result/reason_code/correlation_id.
- `AdminUsersService` (OPS-010): `GET /admin/users` EXISTS — `listStaffUsers(limit, offset)`, projection INCLUDES unmasked `email`+`phone_number`, ordering `created_at DESC` (no id tiebreaker), no search/filters; gated `users.manage`.
- `AdminVerificationService` (OPS-014): `GET /admin/verifications?status=`, `POST /admin/verifications/{entity_type}/{entity_id}/approve|reject` under `org.verify`; audits `org.verify.approve|reject`; owner notifications in-app via `NotificationCreatorService`.
- Organization admin controller (OPS-012): `GET/POST /admin/organizations`, `…/members…` under `org.member.manage`.
- `dataInventory.discoverTables()` exists (account-data) — used for owner-scoped erasure/export, NOT a health API.

## Actual existing permissions (seeded, DB-verified)

`users.manage`, `org.member.manage`, `doctor.profile.manage`, `org.verify` — each granted to `admin` only. Role vocabulary has **no `support_supervisor`** (CHECK constraint: admin/caregiver/doctor/patient/pharmacist/support).

## Actual existing admin OpenAPI paths

`/admin/users(+/{id}/role|status)`, `/admin/verifications(+/approve|reject)`, `/admin/organizations(+/members…)`, `/admin/reminders…`, `/admin/notifications`. Spec: hand-maintained `openapi/openapi-v1.yaml` (237 paths) gated by `npm run openapi:check` (lint + path validation); panel consumes a committed snapshot copy pinned by `apiContract.test.js`.

## Actual gaps vs Phase-3 requirements

1. No `GET /admin/overview`; no `admin.overview.read` permission.
2. `GET /admin/users`: no `page`-based pagination (limit/offset today), no search (`q`), no role/status/date filters, no PII gating (email/phone always unmasked), no `users.read`/`users.pii.read` permissions, no id tiebreaker.
3. No `GET /admin/users/{id}` detail; no health sections; no `users.health.read`.
4. No `GET /admin/audit` / `POST /admin/audit/export`; no `audit.read`/`audit.export` permissions; audit table lacks `organization_id/correlation_id/result/ip`; lacks composite indexes `(entity_type, created_at)` and `(performed_by, created_at)`.
5. No dedicated pharmacies roster / doctors roster admin list endpoints (verification queue covers PENDING cases only).

## Requirement mismatches → smallest safe resolutions (documented, not invented)

| Prompt says | Repo truth | Resolution |
|---|---|---|
| `@Roles(ADMIN)` AND `admin.overview.read` | OPS-011/016 locked: permission-only gates; role-agnostic delegation by design; `@Roles` would fight the grant model | Gate = `admin.overview.read` permission only. Role is never sufficient alone (satisfies the intent); mismatch disclosed in OPS-030 report section. |
| `orgs.read` / `orgs.verify` | actual codes `org.member.manage` / `org.verify` | Keep `org.verify` (existing queue/decisions). Seed NEW `orgs.read` for roster reads; mutations stay `org.member.manage`. |
| audit default access ADMIN + `support_supervisor` | no `support_supervisor` role exists | `audit.read`/`audit.export` seeded to `admin` only; documented (support context is OPS-045). |
| Admin sees health with `users.health.read` + reason | OPS-015 locked policy: NO admin bypass; active connection required even for admin (signed OPS-004 decision) | OPS-032 health sections require `users.health.read` (route) AND pass `AuthorizationPolicyService.requireView` (L2+, `access_reason` mandatory) → in practice denied without a real relationship. Denied is shown truthfully with `reason_code`. Any admin-health override = PRODUCT DECISION REQUIRED, not implemented. |
| reason source `support_ticket_id` or `admin_justification` | only `access_reason` (free text) is contractually supported (OPS-015, OpenAPI-documented) | Use `access_reason`; missing ⇒ 400 (`MISSING_ACCESS_REASON` semantics preserved: route returns 400 before policy denial; permission-missing stays 403). |
| erased user → truthful 404/410 | erasure hard-deletes the row; `account.data_erased` audit row survives | no user row + no erasure record ⇒ 404; no user row + `account.data_erased` record ⇒ 410 `USER_ERASED`. |
| EXPORT_DEFAULTS pattern | does not exist yet anywhere | Implement ONCE in the audit export service as `EXPORT_DEFAULTS = { ipWindowSec: 3600, ipLimitPerWindow: 6, cooldownSec: 60 }` exactly as specified. |
| 10k-row search benchmark | benchmark infra absent | local script + `EXPLAIN ANALYZE` on a throwaway DB, results recorded in report (local env only, no universal promise). |

## Panel state (verified)

`/admin` renders an honest "features in later phases" landing behind `RequireRole(['admin'])`; typed registry `src/api/endpoints.js` + committed OpenAPI snapshot pinned by `apiContract.test.js`; React Query layer with session-scoped keys + logout `clearSessionCache()`; MUI rtl theme; nav `NAV_BY_WORKSPACE` per workspace. Panel needs: Admin Overview page, Admin Users page, User-360 tabs, Audit Center, rosters/verification queue — all as real React Query consumers with loading/empty/error/403 states.
