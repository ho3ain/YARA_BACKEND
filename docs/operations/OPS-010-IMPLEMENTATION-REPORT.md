# OPS-010 — IMPLEMENTATION REPORT (Phase 1 · Staff account provisioning)

## 1. Exact objective
Create/edit/suspend staff accounts (support agent / doctor / pharmacist / admin) and grant roles **without hand SQL**: an admin surface `admin/users` with canonical password format, invite metadata, role/status management, self-lockout protection, and an audit row per mutation (roadmap OPS-010).

## 2. Baseline (reproduced this turn, not trusted from history)
git `99c5a6d` clean · tsc **21** · jest **107 suites (93/14) / 717 tests (637/80)** · openapi:check **EXIT=0 (Code 224 / Spec 225)** · migrations **15/15** clean on empty DB · build EXIT=0 · real boot OK · jest-e2e harness (test/) **pre-existing 5/5 suites fail at AppModule boot in this environment** (documented dead end — e2e proof therefore uses the spawned compiled server pattern).

## 3. Evidence inspected
`auth.users` (role varchar(50) unconstrained; `status` already exists, default 'active'); `register.dto.ts`/`update-user.dto.ts` narrow; role hard-coded in registration services; canonical bcrypt format in `auth.service.ts` (`bcrypt(password+salt, 12)`, salt=16B hex; `verifyPassword` reads exactly this — BUG-15 lesson); `RolesGuard` empty-config allow (recorded defect, OPS-011/016); `JwtAccessStrategy.validate` builds identity from token claims only (no DB read); login previously ignored `status`; admin controller pattern `content-admin.controller.ts`; `AuditService.log`; `MAIL_TRANSPORT` (smtp|logging, `MailSendResult{accepted,...}`); `NotificationCreatorService.create` (IN_APP real); migration naming `<ts>-<Name>.ts` (15 existing, latest 1789000000004).

## 4. Current implementation (after this step)
`admin/users` (JwtAccessGuard + RolesGuard, `@Roles(ADMIN)`): `GET /admin/users` (explicit projection list, limit/offset), `POST /admin/users` (create staff: admin|support|pharmacist|doctor — patient/caregiver deliberately excluded as self-registration roles; duplicate email/phone → 409; canonical bcrypt digest; `invited_by`=actor; `must_change_password`=true; invite email via real MAIL_TRANSPORT with truthful outcome recorded; SYSTEM in-app welcome notification; audit `auth.user.create`), `PATCH /admin/users/:user_id/role` (self-lockout rule: own role change → 403; last-active-admin demotion → 409; audit `auth.user.role_change` {from,to}), `PATCH /admin/users/:user_id/status` (active|suspended only; self → 403; suspending last active admin → 409; audit `auth.user.suspend` / `auth.user.status_change` for reactivation). Login-side enforcement: `validateUser` refuses non-active accounts **after** password verification (suspension never revealed to credential-guessers; generic 'Invalid email or password' preserved).

## 5. Gap analysis (before → after)
No admin provisioning path existed (the platform "had no members"); role column accepted any string; no invite provenance; no forced password change; suspended accounts could log in freely.

## 6. Implementation
See §4. Permission `users.manage` from the locked contract is **sequenced to OPS-011** by the roadmap itself (permission layer does not exist yet; `@Roles(ADMIN)` is the enforcement of this step).

## 7. Files changed
NEW: `src/modules/admin-users/{admin-users.module.ts, controllers/admin-users.controller.ts, services/admin-users.service.ts, dtos/staff-user.dtos.ts}` · `src/migrations/1790000000000-StaffProvisioningFoundation.ts` · `src/modules/auth/auth.service.spec.ts` · `src/modules/admin-users/services/admin-users.service.spec.ts` · `scripts/ops-010-e2e.mjs` · MODIFIED: `user.entity.ts` (+invited_by, +must_change_password) · `auth.service.ts` (suspended check in validateUser) · `app.module.ts` (module registration) · `openapi/openapi-v1.yaml` (4 operations, new `admin-users` tag).

## 8. Database changes
Migration `1790000000000-StaffProvisioningFoundation`: CHECK `CHK_users_role_allowed` pinning role to the six enum values (fail-closed direction); additive columns `invited_by uuid REFERENCES auth.users` (nullable — self-registered users have no inviter) and `must_change_password boolean NOT NULL DEFAULT false`. Non-destructive; no data rewritten; down drops exactly these.

## 9. API changes
4 new admin operations documented in `openapi-v1.yaml` with bearer security + 401/403 (+400/404/409 where applicable). OpenAPI gate: EXIT=0, Code **227** / Spec **228** (was 224/225).

## 10. Authorization changes
Admin-only surface enforced by JwtAccessGuard+RolesGuard server-side; service re-checks the staff-role boundary (fail closed even against a bypassed DTO); self-lockout (role change/suspend on self → 403); last-active-admin protection (demote/suspend → 409).

## 11. Audit changes
`auth.user.create` (payload: email, role, invited_by, must_change_password, invite_mail outcome — truthful accepted/transport/error; **never** password material) · `auth.user.role_change` {from,to} · `auth.user.suspend` {from,to} — reactivation recorded as `auth.user.status_change` (documented minimal extension: the suspend event name must never describe a reactivation). One row per mutation (e2e asserts rows == successful mutations).

## 12. Tests
Unit: `admin-users.service.spec.ts` (13 tests — canonical bcrypt verified via real `bcrypt.compare`, projection excludes hash/salt, audit payload has no password material, mail-failure recorded as not-accepted, duplicate 409, patient-role rejected, self-lockout ×2, last-admin ×2, 404, suspend/reactivate audit names) + `auth.service.spec.ts` (4 tests — active passes, suspended 401 after password verifies, wrong-password never reveals suspension, unknown 401). **17/17 pass.**

## 13. Exact gate results (after)
tsc **21** (identical, 0 new) · jest **109 suites (95 pass / 14 fail) / 734 tests (654 pass / 80 fail)** — +2 suites, +17 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0 (Code 227 / Spec 228)** · migration:run on empty DB **EXIT=0, 16/16** · build **EXIT=0** · `node scripts/ops-010-e2e.mjs` **PASS — 18/18 steps** (real server + real PG; chain: anon 401 → patient 403 → admin creates agent 201 → agent login 200 → agent 403 → role change 200 → audit create+role_change with from→to, no password material → suspend 200 → suspended login 401 → self-role 403 → audit rows == 3).

## 14. Security verification
Server-side enforcement only (no client trust); deny-by-default via guard order; no wildcard permissions (none exist yet); suspended ⇒ login refused (live-token cutoff is owned by OPS-011 per-request permission resolution, per roadmap sequencing); no secrets in audit (asserted); explicit response projection (no hash/salt leakage); invite mail outcome truthful (accepted=false when transport fails — never rendered as sent).

## 15. Regression result
All prior gates identical or better: tsc 21=21; failing suites 14=14; failing tests 80=80; OPS-003 openapi green; OPS-001 migration baseline intact (16th migration additive); OPS-002 repaired specs untouched.

## 16. Commit
`feat(ops): OPS-010 — staff account provisioning (admin/users): canonical bcrypt invites, role CHECK + invited_by/must_change_password migration, self-lockout + last-admin guards, auth.user.* audit rows, suspended-login cutoff; 17 unit tests + 18-step real-server e2e PASS`

## 17. Remaining risks
First-admin bootstrap has no API (needs an admin by definition) — roadmap AC covers the three staff roles via API; bootstrap mechanism remains a product decision for a later ops step (documented, not invented). Live access tokens of suspended users remain valid until expiry for role-gated legacy routes until OPS-011's per-request resolution lands (roadmap sequences this). `must_change_password` is recorded but first-login enforcement is not claimed anywhere (roadmap adds the column; no fake capability claimed).

## 18. Why the next step was started
OPS-011 (permission layer) depends on OPS-010 + OPS-004 — both complete, gates green → started per authorization.
