# PHASE 3 IMPLEMENTATION REPORT — ADMIN FOUNDATION (OPS-030…034)

Executed 2026-09-10, sequentially, one independent commit per OPS, gates verified **before** each commit. Everything below was verified in the repo / DB / real running stack; nothing is assumed from docs.

---

## 1. Verdict

```
OPS-030 — COMPLETE
OPS-031 — COMPLETE
OPS-032 — COMPLETE
OPS-033 — COMPLETE
OPS-034 — COMPLETE

PHASE 3 — COMPLETE
NEXT PHASE: OPS-040+ / Phase 4 (named, NOT implemented — nothing of Phase 4 was built)
```

Integration sweep on final HEAD (both repos clean at the hashes below): all five real-stack e2e gates re-run back-to-back — `ops-030 ALL GREEN`, `ops-031 ALL GREEN`, `ops-032 ALL GREEN`, `ops-033 ALL GREEN`, `ops-034 ALL GREEN`.

## 2. Scope & Method

- Exactly OPS-030→034, nothing outside the batch except strictly-required shared plumbing (AuthModule import in audit/pharmacy modules, `orgs.read` seed).
- Backend pre-commit gates per OPS: `tsc` = 21 (baseline unchanged, all pre-existing spec errors), targeted jest green, verification lint **without `--fix`**, `npm run openapi:check`, migration down/up on a throwaway DB, real-stack e2e (`scripts/ops-0NN-e2e.mjs`, throwaway DB dropped in `finally`).
- Panel pre-commit gates per OPS: `CI=true npm run test:ci` green, `npm run lint` 0, `CI=true npx react-scripts build` EXIT=0, OpenAPI snapshot refreshed (apiContract green).
- No mock data, no hard-coded KPIs, no silent fallbacks; error ≠ 0, 403 ≠ empty, 404/410 distinct from generic failure.

## 3. OPS-030 — data-backed admin overview

- `GET /admin/overview` (`admin.overview.read`, migration `1791000000000`, down/up verified): every KPI is a concurrent SQL `COUNT` over real tables; no row loading, no cache, no N+1. Alerts = the REAL pending-verification queue length.
- Gate: permission-only (`@Permissions` + fail-closed live resolution); e2e proves revocation → 403 for an admin (role is not enough).
- Evidence: 4 unit tests; `ops-030-e2e.mjs` 17/17 (KPI == SQL count for every metric); EXPLAIN recorded (seq scans appropriate at this scale, no invented index).

## 4. OPS-031 — admin users workspace

- `GET /admin/users` rebuilt: `users.read` gate (migration `1791000000001` seeds `users.read` + `users.pii.read`), 1-based `page/limit` (the repo's ONE pagination convention), bounded `q` over email/phone (≤64 chars, `%`/`_` escaped, parameterized), role/status/created-range filters, stable order `created_at DESC + user_id ASC`.
- PII masked **by the server** (`l***@d***`, `+98X***XX`) without `users.pii.read`; unmasked response audited ONCE per request as `users.pii.reveal` with a payload carrying NO PII (`{scope, q_present, result_count}`). Writes stay under `users.manage` (method-level override).
- Evidence: 5 new unit tests (module 18/18); `ops-031-e2e.mjs` 14/14; 10k-row local benchmark 1.4–2.2 ms (pg_trgm not justified — documented).

## 5. OPS-032 — permissioned admin user 360 (highest privacy risk)

- `GET /admin/users/{user_id}` (`users.read`): identity/account/role-profile facts ONLY — zero clinical fields in the response shape. Masking as OPS-031; unmasked ⇒ per-target `users.pii.reveal` audit (no PII in payload).
- `GET /admin/users/{user_id}/health?access_reason=` (`users.health.read`, migration `1791000000002`): blank reason → **400 `MISSING_ACCESS_REASON`** (client error, distinct from permission 403); then the LOCKED OPS-015 `requireView` chain — no admin bypass, active connection mandatory, every decision audited `health.view` (denials audited too). Allowed = 3 bounded queries (take 50) keyed on the profile `patient_id` (clinical FKs reference `user_profiles.patients` — resolved, never assumed).
- Unknown user → 404; erased user → **410 `{error_code:'USER_ERASED'}`** proven by the surviving `account.data_erased` audit row.
- Evidence: 5 unit tests; `ops-032-e2e.mjs` 22/22; Panel: tabs حساب/سلامت, health query LAZY (enabled only after a submitted non-blank reason — nothing prefetches clinical data into React Query cache), 403 denial renders the policy `reason_code` and «این «عدم دسترسی» است، نه «فقدان داده»».

## 6. OPS-033 — admin audit center

- Built **on the real audit log** — the audit module hosts the center; NO parallel/second table. Additive migration `1791000000003` (down/up verified): nullable `organization_id/correlation_id/result/ip`, composite indexes `(entity_type,created_at)` + `(performed_by,created_at)`, seeds `audit.read`/`audit.export` → admin. Legacy rows (NULL new columns) read fine (e2e asserts a legacy-written raw-PII row reads back unchanged AND masked).
- `GET /admin/audit` (`audit.read`): `{total,page,limit,items}`, projection WHO/WHAT/WHEN/TARGET/RESULT with structured columns, stable order `created_at DESC + id`; server-side filters `entity_type/entity_id/actor/action/from/to`; payloads **masked server-side** (email/phone shapes, `/(password|token|secret|hash|salt|note|body|content|data)/i` redacted, arrays ≤10, depth ≤4, truncation 600) — raw JSONB is never dumped.
- Self-audit recursion boundary: each read writes ONE `audit.read` row via plain insert (no re-entrant logging service); e2e proves +N reads ⇒ exactly +N rows.
- `POST /admin/audit/export` (`audit.export`): CSV (header + same columns), hard cap `EXPORT_MAX_ROWS=10000`, same masking, itself audited `audit.export {scope,row_count,filters}`; throttle `EXPORT_DEFAULTS = {ipWindowSec:3600, ipLimitPerWindow:6, cooldownSec:60}` — single source in `admin-audit.service.ts` — → **429 `AUDIT_EXPORT_THROTTLED` + `Retry-After`**.
- Evidence: 7 unit tests; `ops-033-e2e.mjs` 23/23 (403 matrix for read+export, exact filters/pagination, masking incl. legacy row, self-audit delta, masked CSV, throttle 429 + Retry-After 60).
- Panel: AuditCenterPage (real rows, filter chips, 1-based pagination, detail drawer of the SERVER-masked payload, denied≠allowed chips), export only with `audit.export`, 429 shown truthfully with the server hint, never auto-retried.

## 7. OPS-034 — admin organization rosters + verification

- `GET /admin/organizations` — RESHAPED to the paged/filtered roster `{total,page,limit,organizations}`; **gate split**: reads now `orgs.read` (migration `1791000000004`, down/up verified, seeds the permission + the pharmacies `verification_status` index), writes stay `org.member.manage` (method-level). e2e proves the split: with `orgs.read` revoked, `POST /admin/organizations` still 201 while ALL roster GETs → 403.
- `GET /admin/pharmacies` (`orgs.read`): filters `q/verification_status/active/has_branch`; `branch_count` and `active_refill_count` are REAL aggregates (two grouped queries over `pharmacy_branches` and `refill_requests status='PENDING'` — the existing table/vocabulary, nothing invented), page-bounded, no N+1.
- `GET /admin/doctors` (`orgs.read`): WORK DATA ONLY — `doctor_id/first_name/last_name/license_number/verification_status/verified_at` + `account_status` mapped from `auth.users.status`; **no email, no phone, no clinical fields** (asserted absent in unit + e2e). Escaped ILIKE name search; e2e asserts `q=Doc%` → truthful 0 (escaping works).
- Verification queue UI: `GET /admin/verifications?status=` + audited approve/reject (org.verify); rejection requires a written note — enforced in the dialog (disabled submit) AND server 400/403 shown truthfully, never swallowed.
- **Regression caught by the OPS-016 route-coverage spec**: removing the controller-class `@Permissions` initially left `DELETE /admin/organizations/:org_id/members/:member_id` unguarded — the foundation test failed and the method got an explicit `@Permissions('org.member.manage')` (suite back to 5/5). The guard did exactly its job; recorded here honestly.
- Evidence: 6 new unit tests (projection privacy, filter/escape, aggregates-vs-SQL, 0-defaults); `ops-034-e2e.mjs` 28/28; Panel: AdminRostersPage (tabs سازمان‌ها/داروخانه‌ها/پزشکان, per-tab server filters, real counts, no PII requested for doctors) + AdminVerificationQueuePage; `salamat_application` migrated 21 → **25** (…001+…002+…003+…004), all six new permissions verified seeded.

## 8. Commits (exact hashes)

| OPS | backend | panel | subject |
|---|---|---|---|
| 030 | `532f51f` | `e40833a` | `feat(ops-030): add data-backed admin overview` |
| 031 | `4438d96` | `88f0e27` | `feat(ops-031): add admin users workspace` |
| 032 | `ab3895b` | `fb72891` | `feat(ops-032): add permissioned admin user 360` |
| 033 | `f5bf1ff` | `73dc0f4` | `feat(ops-033): add admin audit center` |
| 034 | `dfdc7a5` | `dfc8b31` | `feat(ops-034): add admin organization rosters and verification` |

**Deviation disclosure (commit subjects):** OPS-030/031/032/033 subjects carry a long appended detail after the required bare message; only OPS-034 uses the exact bare subject. The appended text was documentation, not behavior change, but it deviates from the instructed exact subjects — disclosed as required. No history rewrite was performed to hide it.

## 9. Permissions & migration ledger

| Migration | Seeds / schema | Status |
|---|---|---|
| `1791000000000` | `admin.overview.read` | applied (was already), down/up verified |
| `1791000000001` | `users.read`, `users.pii.read` | applied, down/up verified |
| `1791000000002` | `users.health.read` | applied, down/up verified |
| `1791000000003` | `audit.read`, `audit.export` + audit columns/indexes | applied, down/up verified |
| `1791000000004` | `orgs.read` + pharmacies verification index | applied, down/up verified |

`salamat_application`: `typeorm_migrations` 21 → **25** (this phase completed the previously-UNVERIFIED …001+…002+…003 runs and added …004); permission rows verified by SQL query. All seeded permissions are granted to **admin only** — the role CHECK vocabulary has **no `support_supervisor`** (verified), so no support-team grants were invented (disclosure, not a shortcut).

## 10. Contract surface added/changed (OpenAPI, `openapi:check` EXIT=0; panel snapshot in sync)

`GET /admin/overview`; `GET /admin/users` (paged/filtered/masked); `GET /admin/users/{user_id}`; `GET /admin/users/{user_id}/health`; `GET /admin/audit`; `POST /admin/audit/export`; `GET /admin/organizations` (reshaped, paged); `GET /admin/organizations/{org_id}/members` (now `orgs.read`); `GET /admin/pharmacies`; `GET /admin/doctors`. Schemas: AdminOverviewResponse, AdminUsersListResponse, AdminUserDetailResponse, AdminUserHealthResponse, AdminAuditListResponse, AdminOrganizationsListResponse, AdminPharmaciesListResponse, AdminDoctorsListResponse.

## 11. Frontend architecture compliance (Phase-2 reuse — no second system)

Same OperationsShell, RequireAuth/RequireRole/RequirePermission (every new route guarded — hiding nav is not authorization), ONE typed endpoint registry + ONE axios client with correlation ids + error envelope `{code,status,message,correlation_id,path}`, React Query with session-scoped keys + memoized params (no useEffect fetching, no localStorage business state), MUI RTL with Persian labels, 403 rendered as a permission state distinct from empty, states truthful everywhere. Sensitive actions keep explicit reason/confirmation states (health access reason; reject-note).

## 12. Verification gates (summary)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 21 errors — EXACTLY the pre-existing baseline (spec errors + `scripts/build-openapi-spec.ts` stub path); zero new |
| Full backend jest | 124 suites: 110 pass / **14 fail = proven pre-existing** (stash-run at OPS-033 HEAD shows the identical 14 suites / 80 tests failing — all in medication/reminder/symptom/activities foundations, untouched by Phase 3). Phase-3-owned suites: audit+admin-users+organization+pharmacy+userProfile = 57/57 green; new OPS-034 suites 6/6. |
| Verification lint (no `--fix`) | New Phase-3 files clean; edited organization controller/service files at HEAD parity (7=7 / 11→10) |
| `openapi:check` | EXIT=0 every OPS; panel apiContract green after each snapshot refresh |
| Migrations | down/up verified per OPS on throwaway DBs; `salamat_application` 25 |
| Real-stack e2e | ops-030 17/17, ops-031 14/14, ops-032 22/22, ops-033 23/23, ops-034 28/28 — ALL GREEN on final HEAD |
| Panel | 88/88 tests (21 suites), lint 0, `CI=true` build EXIT=0 — verified BEFORE each commit |

## 13. Privacy & security analysis

- PII is masked by the SERVER (never frontend-only); privacy tests assert forbidden fields ABSENT in JSON bodies, audit payloads, and (for health) that nothing enters the React Query cache without an explicit reason.
- 403 is always distinguishable from empty; 401/403 matrices e2e-tested for every new surface; permission revocation takes effect on the next request (live resolution, no token claims).
- Audit self-logging has a verified recursion boundary; the export throttle is per-IP+per-actor with `Retry-After`; every privileged reveal/health/export/decision writes an audit row with actor+target and no PII.

## 14. Known limitations, risks & debt

**BLOCKER** — none.

**P1**
- Export throttle is in-memory, single-node (as implemented). Multi-node deployments need Redis (or DB) counters — noted in code; otherwise the 6/hour cap is per-node.
- 14 pre-existing failing backend suites (80 tests, medication/reminder/symptom/activities foundations + tsc baseline) predate Phase 3 and are untouched; they mask regressions in those domains and should be repaired in a dedicated pass.

**P2**
- CRA / react-scripts debt continues: deprecation warnings, `CI=true`-warnings-as-errors brittleness, slow builds. Migration to Vite (or similar) remains open and is intentionally not done in this batch (no dependency changes rule).
- Roster KPI-style endpoints run unindexed ILIKE name searches; at 10k-scale the measured cost is milliseconds, but growth will need trigram indexes (documented, not invented now).
- The roadmap ledger (`YARA_ROADMAP_OF_BUILDING_PANEL.md`) is missing rows for OPS-023/024/025 — not back-filled in this batch; disclosed rather than silently edited.

**P3**
- `verified_note`/owner email etc. are deliberately absent from rosters; a future "roster detail" surface would need its own permission decision.
- Audit-center date filters accept full ISO datetimes; the UI narrows to `datetime-local` — server remains authoritative.
- `admin.overview.read`-style docs strings in OpenAPI mention `auth.user.created` as an example action; the real action vocabulary is `auth.user.create|role_change|suspend|status_change` (e2e-locked).

## 15. Next phase (named only)

`NEXT PHASE: OPS-040+ / Phase 4` — named per instructions and NOT implemented: no Phase-4 code, routes, permissions, or docs were produced in this batch.

---

Final state: `salamat_backend` @ `dfdc7a5` (clean), `salamat_panel` @ `dfc8b31` (clean), `salamat_application` @ 25 migrations, no leftover e2e databases.
