# OPS-016 — IMPLEMENTATION REPORT (Phase 1 · Route-coverage guard + final Phase-1 gate)

## 1. Exact objective
Roadmap §OPS-016: a foundation spec proving "no unguarded operation" — scan the router via `@nestjs/testing`, require every operation route to carry an auth boundary or sit on an explicit in-file allowlist WITH reason; normalize all `@Roles` to the enum (no literal drift); plus the final Phase-1 integration gate (scenarios A–H) exercised against the real Phase-1 contracts. `RolesGuard` treats missing `@Roles` as allow — absence of authorization must be a build-time failure, not a production 403-less hole.

## 2. Baseline
git `4e18733` (OPS-015) clean · tsc 21 · jest 116 suites (102/14) / 792 tests (712/80) · openapi:check EXIT=0 · migrations 20/20 · OPS-010…015 e2e PASS.

## 3. Evidence inspected
- 62 `@Controller` files; static grep showed zero-metadata controllers (account, app-lock, auth, auth/device, communication, connections, connection-requests, user/devices) — all but the EMPTY `CommunicationController` carry `@UseGuards` per class/method (JwtAccessGuard / InstallOrJwtGuard).
- Guard vocabulary in controllers: JwtAccessGuard (×64), RolesGuard (×51), PermissionGuard (×4), JwtAuthGuard (×3), InstallOrJwtGuard (×3 — composes JwtAccessGuard), HealthDataConsentGuard (×2 — composes the JWT chain), JwtRefreshGuard (×1).
- `notificationAdmin.controller` is registered → `POST /admin/notifications` is a real role-only route; no `admin/doctors` prefix exists (doctor admin access rides `doctor/profile/:user_id` with the users.manage object-level check — OPS-013).
- `POST /auth/logout` deliberately carries NO guard (logout must succeed with a dead token); `POST /auth/device/register` is the pre-account install-principal claim (throttled; the account-attaching `/link` IS JWT-guarded).
- Global guards: only `ThrottlerGuard` (APP_GUARD) — rate limiting, not authorization.

## 4. Current implementation (after this step)
- NEW `src/modules/security/route-guard-coverage.foundation.spec.ts` — compiles the REAL `AppModule` under `@nestjs/testing` (DataSource + notification queue stubbed: metadata only, no Postgres/Redis), walks `ModulesContainer` → every controller → every HTTP handler, and reads PATH/METHOD/`@Roles`/`@Permissions`/`@UseGuards` metadata. 294 routes on 62 controllers scanned in ~2s. Five tests:
  1. **sanity** — scan saw >100 routes on >40 controllers (a broken scan must fail loudly, never pass vacuously);
  2. **auth boundary** — every route has roles/permissions metadata or an auth guard, or matches the PUBLIC_ROUTE_ALLOWLIST (8 entries, each with an in-file reason: login, refresh, request-otp, verify-otp, register×2, logout, device/register, dev-login);
  3. **permission namespaces** (OPS-011 arch rule: role is not enough in `admin|support|pharmacy|doctor|content/admin`) — every route there demands `@Permissions` or matches PERMISSION_NAMESPACE_ALLOWLIST (5 entries with owner + retirement step: admin/notifications, admin/reminders, content/admin → OPS-100/OPS-030/OPS-090…092; doctor/profile → stays object-gated by OPS-013 contract; pharmacy/pharmacist → membership-derived scoping until OPS-070…072);
  4. **role normalization** — every `@Roles` value passes `normalizeUserRole` (no literal drift);
  5. **allowlists are alive** — every entry matches ≥1 real route (no stale entries) and carries a non-trivial reason.
- NEW `scripts/ops-016-e2e.mjs` — the final Phase-1 integration gate: scenarios A–H end-to-end on the real stack (see §12).

## 5. Gap analysis (before → after)
| Before | After |
|---|---|
| "No @Roles = allow" silence — nothing fails if a route ships without any guard | The whole real router is scanned at test time; an unguarded route fails the suite unless an allowlist entry owns it with a reason |
| 5 string-literal vs enum `@Roles` files (roadmap Why) — drift invisible | Every role literal is validated through `normalizeUserRole` in the spec |
| Phase-1 authorization correctness proven per-step (separate e2e scripts) | One final gate composes provisioning → permissions → membership → health policy (A–H) against a single freshly-migrated DB |

## 6. Implementation notes
- The scan reads the module graph WITHOUT `app.init()` — no HTTP adapter, no cron/queue/DB lifecycle starts; jest stays handle-clean (verified: suite finishes in ~2s, full `npx jest` run shows no open-handle hang).
- `GUARDS_METADATA` comes from `@nestjs/common/constants` (`__guards__`) — reading it from `@nestjs/core/constants` silently yields `undefined` (caught by the sanity test during development: offenders included routes that ARE class-guarded).
- Allowlist philosophy: entries are the roadmap's "temporary allowlist with owner/date" — each names the step that retires it. `matches()` treats an undefined method as ANY for namespace entries.
- The e2e fixtures mirror the OPS-012 harness tiering exactly (separate owner identities; API-provisioned staff members WITH pharmacist profiles; org row mirroring the backfill) so the scenarios exercise the real membership-derived scoping, not owner fallbacks.

## 7. Files changed
- NEW `src/modules/security/route-guard-coverage.foundation.spec.ts`
- NEW `scripts/ops-016-e2e.mjs`
- (No production source file changes — the guard is a spec, per the roadmap "Backend Work" definition.)

## 8. Database changes
None. No migration; OPS-001 baseline untouched.

## 9. API changes
None (spec-only step + e2e harness).

## 10. Authorization changes
None at runtime. The step's authorization value is preventive: any FUTURE route without an auth boundary (or with an unknown role literal, or a permission-namespace route without `@Permissions` and without a reasoned allowlist entry) fails `npx jest` before it can ship.

## 11. Audit changes
None in the spec. The final gate re-verifies the audit chain end-to-end: `health.view` rows (allowed + denied, reason + correlation id) and the org lifecycle audits already covered by OPS-010…014 e2e.

## 12. Tests
- `route-guard-coverage.foundation.spec.ts` (5 tests, all green): sanity scan (294 routes / 62 controllers), auth-boundary coverage, permission-namespace rule, role-literal normalization, allowlist liveness+reasons.
- `scripts/ops-016-e2e.mjs` — 24 real-server steps composing scenarios A–H:
  - **A legit member ALLOW** — staff member A lists refills → 200, sees ONLY org A's row;
  - **B wrong org DENY** — member B's list excludes org A rows; B acting on org A's refill row → 403 (object-level cross-tenant);
  - **C missing permission DENY** — support without the grant → 403 `PERMISSION_DENIED` on admin/users;
  - **D suspended DENY** — suspend membership → SAME token → 403 immediately; reactivate → 200 again (current-state resolution);
  - **E missing relationship DENY** — doctor without connection → 403 `HEALTH_ACCESS_DENIED`/`NO_ACTIVE_CONNECTION` + deny audit;
  - **F revoked relationship DENY** — revoked connection → 403 instantly;
  - **G sensitive read ALLOW + view audit** — connection + `access_reason` → 200 + `health.view` allowed with reason + correlation id;
  - **H denied sensitive read** — L2 without reason → 403 `MISSING_ACCESS_REASON` + deny audit.

## 13. Exact gate results (after)
tsc **21** (identical) · jest **117 suites (103/14) / 797 tests (717/80)** — +1 suite, +5 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** (Code 236/Spec 237) · build **EXIT=0** · migration:run on empty DB **EXIT=0 (20/20, twice)** · e2e final regression on fresh DBs: OPS-010 **PASS**, OPS-011 **PASS**, OPS-012 **PASS**, OPS-013 **PASS** (DB#1) · OPS-014 **PASS**, OPS-015 **PASS**, OPS-016 **PASS (24 steps, A–H green)** (DB#2).

## 14. Security verification
- The route scan is the standing guard against silent authorization gaps: any new controller/route is automatically covered (registered = scanned).
- Every scenario of the A–H gate proves a DENY on a cross-boundary attempt (cross-tenant row, missing permission, suspended membership, missing/revoked relationship, missing access reason) and the ALLOW paths prove the positive contract with its audit trail.
- Scenario determinism: the gate resets the support-role grant in its fixture cleanup so "no grant" is factual, not inherited from another harness's leftovers.

## 15. Regression result
All prior-step e2e gates re-run green on fresh DBs after the step (see §13). Failing jest set unchanged (14 suites/80 tests — pre-existing baseline debt, untouched). OPS-001 baseline and all 20 migrations intact.

## 16. Commit
`feat(ops): OPS-016 — route-coverage guard: real-router foundation spec (294 routes/62 controllers; auth-boundary + permission-namespace rules, @Roles enum normalization, reasoned+alive allowlists) and the final Phase-1 integration gate (scenarios A–H, 24-step real-server e2e PASS)` — hash recorded in the ledger.

## 17. Remaining risks
- The namespace allowlist is a living debt list: 5 entries name their retiring steps (OPS-030/070…072/090…092/100). If those steps change scope, the entries must be revised — the spec keeps them visible forever.
- The scan reads runtime registration metadata; a route registered through a non-standard mechanism (e.g. programmatic router wiring) would still be caught by the sanity floor but should be re-checked manually if one is ever introduced.
- `@Roles` normalization validates VALUES; it cannot prove the import style (enum vs literal) — acceptable at runtime, since normalized names are the contract.

## 18. Why the next step was started
OPS-016 is Phase 1's final step; its acceptance criteria hold (spec green; permission-namespace rule enforced; A–H gate green on real contracts). Phase 1 is COMPLETE — the next roadmap step is **OPS-020 (Phase 2 — De-mock the panel and fix the CI build)**, which is OUTSIDE this task's scope and was NOT started.
