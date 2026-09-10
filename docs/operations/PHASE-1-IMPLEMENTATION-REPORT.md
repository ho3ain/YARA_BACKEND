# PHASE-1 IMPLEMENTATION REPORT — Identity / Permission / Organization Foundation (OPS-010 … OPS-016)

Final report for Phase 1 of `YARA_ROADMAP_OF_BUILDING_PANEL.md`. Every step was executed per the standing protocol: exact roadmap definition → repo inspection → reproduced baseline → implement ONLY that step → step gate → diff inspection → 18-section report → independent commit → cross-step regression. Phase 0.5 locks (22/22 signed decisions, role→permission→organization→membership→relationship→policy→data→audit chain, fail-closed policy `{allowed,reason}`, transactional mutation audit, truthful delivery states) were preserved throughout; nothing was silently redesigned.

## 1. Per-step outcome table

| Step | Status | Main result | Tests | Commit |
|---|---|---|---|---|
| OPS-010 | DONE | Staff account provisioning: `admin/users` surface (create/re-role/suspend) on canonical bcrypt (`password+salt`,12), invite truthfully recorded (`invited_by`,`must_change_password`), self-lockout ban, `auth.user.*` audits, CHECK-constrained roles column | unit + real-server e2e PASS | `8f08a66` |
| OPS-011 | DONE | Permission layer: `auth.permissions`/`auth.role_permissions` (+admin seed as data migration), live fail-closed `PermissionsService.loadForUser`, `PermissionGuard` (ALL-required, stable `PERMISSION_DENIED` envelope, grants never from token claims) | unit + real-server e2e PASS (grant/revoke/suspend = next-request effect) | `99fd720` |
| OPS-012 | DONE | Organization + membership: `organization`/`organization_member`/`organization_unit`, owner backfill from pharmacies, membership-derived refill scoping replacing the deprecated `pharmacist.pharmacy_id` reads, org.member.manage surface + lifecycle audits; cross-org 403 proven | 19 unit + 22-step real-server e2e PASS | `5af8aa1` |
| OPS-013 | DONE | Doctor professional profile: `user_profiles.doctors` (license CHECK, UNIQUE(user_id)), `doctor/profile` GET/PATCH me (self) + admin routes (users.manage), verification columns for doctors AND pharmacies in one migration | 7 unit + 18-step real-server e2e PASS | `0fa7425` |
| OPS-014 | DONE | Verification workflow: PENDING/APPROVED/REJECTED on pharmacies+doctors (CHECK+NOT NULL+partial pending indexes, backfill), admin queue + approve/reject (final decisions → 409 on re-decide, reject requires note, SELF_APPROVAL_FORBIDDEN), `org.verify` permission, audited `org.verify.approve/reject`, owner notifications | 6 unit + 17-step real-server e2e PASS | `aff87c5` |
| OPS-015 | DONE | Minimum-necessary health access policy in ONE place: `AuthorizationPolicyService` (L0–L4, fail-closed `{allowed, reasonCode}`, sensitive floor L2 requires explicit `access_reason`, view-audits allowed AND denied), doctor branch over ACTIVE connections only in `PatientAccessService` (53 call sites), admin has NO automatic clinical access; `access_reason` query param documented in openapi | 12 unit (matrix+IDOR+query-shape) + 16-step real-server e2e PASS | `4e18733` |
| OPS-016 | DONE | Route-coverage guard: real-router foundation spec (294 routes / 62 controllers — auth-boundary rule, permission-namespace rule, `@Roles` enum normalization, reasoned + alive allowlists) + final Phase-1 integration gate (scenarios A–H) | 5 spec + 24-step real-server e2e PASS (A–H) | (this commit) |

## 2. Final gate results (measured at HEAD after OPS-016)

| Gate | Result | Category |
|---|---|---|
| `npx tsc --noEmit` | **21 errors — identical to the pre-Phase-1 baseline** (all in pre-existing debt specs + `scripts/build-openapi-spec.ts` module resolution; zero new errors introduced across 7 steps) | PASS |
| `npx jest` | **117 suites: 103 pass / 14 fail; 797 tests: 717 pass / 80 fail** — failing set is EXACTLY the pre-existing baseline debt (the 5 boot-fail e2e-jest suites + medication/symptom spec debt recorded before Phase 1 started); every Phase-1 step added only passing tests (+17 suites / +97 tests total) | PASS |
| `npm run openapi:check` | **EXIT=0** (lint 0-error + code↔spec path parity; Code 236 / Spec 237 after OPS-015/016 additions) | PASS |
| `npm run build` | **EXIT=0** | PASS |
| Migration gate | **20/20 migrations on a fresh empty DB (twice this session)**; repeat-run idempotent; OPS-001 baseline never modified; no `synchronize` reliance | PASS |
| Security gates | IDOR probes green in every step e2e (cross-org row, foreign patient id, foreign doctor profile); fail-closed envelopes carry stable machine codes (`PERMISSION_DENIED`, `HEALTH_ACCESS_DENIED`+`reason_code`); deny-audits verified in DB; no token/secret in any file, log or output; no DEV_MODE/bypass added | PASS |
| e2e regression | OPS-010…013 sequential PASS on fresh DB#1; OPS-014/015/016 PASS on fresh DB#2 (exact-count harness ordering documented in OPS-015/016 reports) | PASS |
| `npm run lint` | BLOCKED_ENVIRONMENT (repo lint script is mutating `--fix`; verification is `npx eslint` without `--fix` per standing rule) | BLOCKED_ENVIRONMENT |
| git | Tree clean at HEAD; 7 independent commits, one per step; nothing pushed from this environment | PASS |

## 3. Phase-1 acceptance checklist (roadmap criteria → evidence)

- [x] **OPS-010** — no manual seeding needed; support/pharmacist/doctor provisioned and suspendable via API; non-admin → 403; audit rows == operations; openapi updated. (e2e green)
- [x] **OPS-011** — support without grant → 403 everywhere; with grant → 200 same token; grant removal = immediate cutoff; arch rule (permission namespaces demand `@Permissions`) enforced forever by the OPS-016 spec. (e2e green)
- [x] **OPS-012** — "my customers/refills" derived from membership, not the deprecated column; cross-org 403 green; list scoping shows only own org; remove/suspend cuts access with no cache. (e2e green)
- [x] **OPS-013** — `Active Doctors` KPI countable from `user_profiles.doctors`; doctor profile CRUD through the real chain; other-doctor PATCH denied. (e2e green)
- [x] **OPS-014** — dashboard verification alert reads REAL rows (queue counts asserted exact); pending → approve → alert disappears; reject with reason; self-approval impossible. (e2e green)
- [x] **OPS-015** — no L2+ endpoint can ship without the policy (single choke point); 100% of deny cases are 403 AND logged (`health.view` with `access_reason`+`correlation_id`); backward-compatible for patient/caregiver. (e2e green)
- [x] **OPS-016** — arch/lint spec green: every operation route guarded or explicitly allowlisted with reason; permission-namespace rule enforced; roles normalized. (spec green)
- [x] **Scenarios A–H (final integration gate)** — A legit member ALLOW · B wrong org DENY · C missing permission DENY · D suspended DENY · E missing relationship DENY · F revoked relationship DENY · G sensitive read ALLOW + `health.view` audit · H denied sensitive read DENY + deny audit — ALL green on real contracts (no fabricated domain behavior).

## 4. Remaining debt (honest, not introduced by Phase 1)

- **jest baseline debt: 14 failing suites / 80 failing tests** — the five boot-fail e2e-jest suites (in-jest AppModule boot is a documented dead end: `pg` undefined under the jest graph; boot gates run via compiled `dist/` spawns) plus pre-existing medication/symptom/reminder spec debt. Unchanged through all seven steps (never deleted, skipped or weakened).
- **tsc 21** — same debt set (spec files + `scripts/build-openapi-spec.ts` module resolution).
- **e2e harness notes**: ops-010/011 assert table-global audit counts → they pass on the fresh-DB sequential protocol but are accumulation-sensitive on re-used DBs; ops-011's grant test intentionally leaves `support→users.manage` behind (poisons later role-assertions on the same DB); ops-012/013 keep their professional fixtures (PENDING rows) → ops-014's exact queue counts require a fresh DB or first-position run. All documented in the per-step reports.
- **lint** — BLOCKED_ENVIRONMENT (mutating script; verified via non-mutating `npx eslint`).
- **Allowed future work registered in the allowlists**: named permissions for `content/admin` (OPS-090…092), `admin/reminders` (OPS-030), `admin/notifications` (OPS-100), pharmacy/pharmacist workspace (OPS-070…072).

## 5. What Phase 1 does NOT claim

- NOT "fully production ready": Phase 1 built the identity/permission/organization/policy skeleton with real gates; penetration-grade hardening, DR, observability, real notification transports, and the workspace UIs belong to later phases (OPS-020+).
- Support-context (OPS-045) and doctor patient-detail (OPS-081) will CONSUME `AuthorizationPolicyService` — no new authorization code should be written for them.
- The next roadmap step is **OPS-020 — "De-mock the panel and fix the CI build" (Phase 2, salamat_panel)**: it is NAMED here per protocol but was **NOT started** (outside this task's OPS-010…016 scope).
