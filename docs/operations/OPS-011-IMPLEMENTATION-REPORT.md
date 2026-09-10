# OPS-011 — IMPLEMENTATION REPORT (Phase 1 · Permission layer)

## 1. Exact objective
Turn "role" into named, revocable permissions: `auth.permissions` + `auth.role_permissions`, a per-request `PermissionsService.loadForUser()`, ONE shared `PermissionGuard` (absorbing ConnectionRolesGuard), fail-closed semantics with a stable machine-readable denial code, and the roadmap-mandated data-migration seed (roadmap OPS-011).

## 2. Baseline
git `8f08a66` (OPS-010) clean · tsc 21 · jest 109 suites (95/14) / 734 tests (654/80) · openapi EXIT=0 (Code 227/Spec 228) · migrations 16/16 on empty DB · OPS-010 e2e PASS.

## 3. Evidence inspected
`roles.guard.ts:22` empty-config allow (recorded defect — see §10/§17); `connection-roles.guard.ts` registered in ConnectionModule but its `connectionRoles` metadata is set by ZERO controllers (a dead gate — verified by grep); AllExceptionsFilter already surfaces a stable `code`/`error_code` from exception responses (machine-readable 403 contract existed); JWT strategies are identity-only; AuthModule provider/export shape; `Users.status` semantics from OPS-010.

## 4. Current implementation (after this step)
- `auth.permissions` (UNIQUE code, `domain.resource.action` vocabulary) and `auth.role_permissions` (PK(role, permission_id), FK→permissions ON DELETE CASCADE, CHECK over the six enum roles; deliberately NO parallel roles table — role identity is the enum, already CHECK-constrained since OPS-010).
- Data-migration seed (roadmap-mandated reference data, not test data): `users.manage` → `admin` — exactly the permission this phase enforces; no speculative catalog rows.
- `PermissionsService.loadForUser(userId)` — live DB resolution per request; unknown user / inactive account / role without grants ⇒ `[]` (fail closed); `hasPermissions` requires ALL listed codes.
- `PermissionGuard` — the one shared gate: `@Permissions(...)` + per-request resolution + 403 envelope code **`PERMISSION_DENIED`** with `details.missing`; attaches the CURRENT grant set to `request.user.permissions` (never into the token); honors the absorbed legacy `connectionRoles` metadata with identical semantics. Routes without `@Permissions` pass untouched — gate PRESENCE for operational namespaces is the OPS-016 arch test's job (documented division, no silent whole-app deny).
- `admin/users` switched from `@Roles(ADMIN)` to `@Permissions('users.manage')` — permission is now the gate; a grant delegates the surface, revocation cuts it, both without code change.
- ConnectionRolesGuard deleted (zero remaining references); ConnectionModule uses PermissionGuard (+AuthModule import).
- AuthenticatedUser gained optional `permissions?: string[]` (request-scoped, not a claim).

## 5. Gap analysis (before → after)
Permission checks did not exist; role was the only gate (and roleless routes were open to any authenticated user by the recorded RolesGuard defect); no revocation story; connection gate was dead code.

## 6. Implementation notes / contract interpretation
- "permissions in request": satisfied by the guard attaching DB-resolved grants to the request identity; the JWT stays identity-only by design (prompt §16 — mutable authorization never rides the token).
- `user_permissions` (temporary per-user grants) from the roadmap's "یا" option: NOT built — no current consumer; documented as deferred, not silently dropped.
- `auth.permission.grant/revoke` audit events: grant changes currently happen only through migrations (no runtime grant API exists in this step's scope); the events are wired to the future role-admin CRUD step (owner: admin panel phase). Not faked here.

## 7. Files changed
NEW: `src/migrations/1790000000001-PermissionFoundation.ts` · `src/entities/auth/{permission,role-permission}.entity.ts` · `src/modules/auth/services/permissions.service.ts` · `src/modules/auth/guards/permission.guard.ts` (+spec) · `src/modules/auth/services/permissions.service.spec.ts` · `scripts/ops-011-e2e.mjs` · MODIFIED: `auth.module.ts` (entities, providers, exports) · `authenticated-user.interface.ts` · `admin-users.controller.ts` (permission gate) · `admin-users.module.ts` (AuthModule) · `connection.module.ts` (guard swap) · DELETED: `connection/guards/connection-roles.guard.ts`.

## 8. Database changes
Two new tables + FK + UNIQUE/PK + CHECK + reverse-lookup index (`IX_role_permissions_permission`) + seeded reference rows (1 permission, 1 grant). Reproducible on empty DB (17/17 migrations run). Down drops both tables.

## 9. API changes
None new; `admin/users` authorization semantics changed (role-gate → permission-gate). openapi:check EXIT=0 (no path changes).

## 10. Authorization changes
Fail-closed per-request resolution; no wildcard permissions; no client-trusted state; no token-borne grants; suspension ⇒ immediate denial through a live token (e2e-proven); the RolesGuard empty-config allow defect remains STRUCTURALLY (legacy routes) but is now fenced for the new surface and its full fix is staged: OPS-016's route-coverage arch test owns gate presence, after which the allow-default can be flipped safely (documented, not hidden).

## 11. Audit changes
No new audit events fired at runtime (grant changes are migration-borne today); `PERMISSION_DENIED` denials carry the stable machine code in the 403 envelope for the Audit Center to consume later. Grant/revoke events deferred with the role-admin CRUD (§6).

## 12. Tests
Unit: `permissions.service.spec.ts` (6 — active resolves grants; suspended/unknown/no-grant ⇒ []; malformed rows ignored; hasPermissions requires ALL) and `permission.guard.spec.ts` (8 — no-metadata pass-through, 401 unauthenticated, PERMISSION_DENIED with details.missing, allow path attaches grants, inactive denied, partial grant denied, connectionRoles absorbed match/mismatch). **14/14 pass.**

## 13. Exact gate results (after)
tsc **21** (identical) · jest **111 suites (97/14) / 748 tests (668/80)** — +2 suites, +14 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** · migration:run on empty DB **EXIT=0 (17/17)** · build **EXIT=0** · `scripts/ops-011-e2e.mjs` **PASS (11/11 steps)**: anonymous 401 · support w/o grant 403 `PERMISSION_DENIED` · grant ⇒ 200 same token (no logout) · revoke ⇒ 403 immediately · re-grant ⇒ 200 · suspended ⇒ 403 despite grant · OPS-010 e2e re-run **PASS** on this build.

## 14. Security verification
Server-side only; deny-by-default for gated routes; revocation/suspension immediate (no logout, no token replay window — the core AC); no invented permissions (1 code, 1 enforcement point); the 403 envelope exposes the stable code + which codes are missing (permission NAMES only — no existence leaks, no policy internals).

## 15. Regression result
tsc 21=21 · failing suites 14=14 · failing tests 80=80 · openapi green · OPS-001 baseline intact · OPS-010 chain re-proven green on this build.

## 16. Commit
`feat(ops): OPS-011 — permission layer: auth.permissions + role_permissions (seeded users.manage→admin), per-request PermissionsService, shared PermissionGuard with PERMISSION_DENIED code (absorbs ConnectionRolesGuard), admin/users moved to permission gate; 14 unit tests + 11-step real-server e2e PASS (immediate grant/revoke/suspend cutoff)`

## 17. Remaining risks
RolesGuard's empty-config allow persists on legacy role-gated routes until OPS-016 (roadmap-owned staging); grant administration UI/API is the admin-panel phase (audit events wired there); no cache exists (per-request query — the hot-path cost is documented and deliberate; revisit only with a revocation-aware cache).

## 18. Why the next step was started
OPS-012 (organization + membership) depends on OPS-010/OPS-004(#11) — complete and green → started per authorization.
