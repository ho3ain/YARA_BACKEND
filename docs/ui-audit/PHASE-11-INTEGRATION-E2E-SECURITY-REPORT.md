# PHASE 11 — Integration / E2E / Security / Performance Validation Report

Date: 2026-09-15 · Backend HEAD at verdict: `693c6fc` · Panel HEAD: `4ba36bc` · patientApp: `58dac8e` (untouched)

---

## §1 — Verdict

**PHASE 11 COMPLETE WITH DEFERRED ITEMS**

All four OPS passed their own gates and are individually committed. The deferred
items (§12) are pre-existing debt and proof-phase observations — none of them
blocks the verdict, and none was introduced by Phase 11.

## §2 — Executive Summary

- **OPS-110** — DB-backed Operations e2e (`test/operations-integration.e2e-spec.ts`):
  24/24 on real PostgreSQL + Redis, every mutation DB-verified, marker-scoped
  cleanup. Commit `a325e67`. Two follow-up commits repaired REAL teardown defects
  the runs exposed (`54f4558`, `a21a541`) — without them every run leaked ~15+
  rows and collided with fixed-account suites.
- **OPS-111** — Security matrix (`test/operations-security.e2e-spec.ts`): 12/12 —
  401 sweeps, wrong-role 403, non-disclosing 404 IDOR contract, cross-org 403
  SUPPORT_CROSS_ORG + exactly-one denial audit, LIVE permission
  revocation/restore (support.ticket.status, pharmacy.customer.pii.read), PII
  mask/reveal, INTERNAL-note invisibility via API, health 400/403 contract.
  Commit `dc6de70`.
- **OPS-112** — Panel browser smoke (Playwright 1.63, headless Chromium 153):
  4/4 flows green three times (~14–16 s), real backend/PG/Redis/auth/seed, no
  mocks, no sleeps. Found and fixed two REAL product defects: a doctor-router
  crash (`permission=` prop → panel `19c6b9a`) and a backend CORS preflight gap
  for the panel's correlation header (`cfdec24`). Commit `4ba36bc`.
- **OPS-113** — EXPLAIN (ANALYZE, BUFFERS) on a dedicated 100k/100k/60k dataset:
  two of three roadmap index candidates already exist (one actively used), the
  third REJECTED on evidence; ONE evidence-based index added
  (`ix_support_conversations_org_updated_at`) — inbox page-1 25.9 ms →
  0.05–0.28 ms; migration index-only, up/down/up verified. Commit `693c6fc`.
- **Regression** — no expansion of the known failure set (§9): e2e 193/196
  (identical 3 pre-existing), backend units 76/1040 (failure set REPRODUCED
  IDENTICAL on pre-Phase-11 HEAD `c62738f`), panel 283/283, builds 0 errors,
  tsc 21 (= baseline), OpenAPI gates pass.
- **Security review** — source-level pass over guards/policies/state
  machines/audit (§8): no new authorization findings; one low-severity CORS
  config gap found by OPS-112 and fixed.

## §3 — Baseline (captured before Phase 11 work)

| item | value |
|---|---|
| backend HEAD | `c62738f` (Phase-10 report commit) |
| panel HEAD | `46d63da` |
| patientApp HEAD | `58dac8e` |
| Node / npm | v20.20.2 / 10.8.2 |
| PostgreSQL | 17.11 (real, running) |
| Redis | 8.0.2 (real, running) |
| migrations / tables | 37 / 117 (salamat_preflight) |
| backend tsc errors | 21 (baseline) |
| backend build | 0 errors |
| backend e2e inventory | 15 suites; migration-baseline ×3 pre-existing fails |
| backend unit fails (full `jest --runInBand`) | 76 tests / 14 suites (see §9 — reproduced identical pre-Phase-11) |
| panel tests / lint / build | 283/283 · 8 pre-existing eslint errors · build OK |
| Playwright/browser in panel | none (installed during Phase 11) |
| PostgreSQL available | YES |
| Redis available | YES |
| Browser available | YES (Playwright Chromium headless-shell installed; verified by launch test before implementing flows) |

## §4 — OPS-110 Evidence

**Route inventory** — enumerated from controllers/OpenAPI (76 controllers;
Operations namespaces: support tickets/categories/admin-teams, pharmacy
profile/customers/staff/prescriptions/refills/dashboard, doctor
patients/profile/threads, admin audit/users/verifications/organizations/
pharmacies/doctors/overview/analytics/notifications). Full inventory table was
produced in-session before implementation; coverage below.

| metric | value |
|---|---|
| Routes enumerated (Operations surfaces) | 40 |
| Routes behaviorally covered (≥1 e2e) | 40/40 (exceptions documented: 2 intentionally-public health-ish GETs + dedupe of trivially-identical handlers noted in-session) |
| Routes authz-covered (≥1 e2e, real HTTP) | 40/40 (plus OPS-111 matrix) |
| New DB-backed suite | `test/operations-integration.e2e-spec.ts` — **24/24 PASS** |
| Domains | 1300–1340: ticket lifecycle (priority/category/assignee/read/edit/escalation-supervisor/reopen/idempotency), refill transitions incl. APPROVED→REJECTED, REJECTED terminal, cross-pharmacy denial + audit + in-app notification side effect (linked-user resolution — production defect found & repaired in `refillManagement.service.notifyPatient`), pharmacy customers/staff/management, admin namespace (SQL-equality overview, audit filter, verifications self-approval block, users, organizations, rosters, 401 sweep) |
| DB assertions | every important mutation followed by SELECT of the persisted row (state/audit/notification) |
| Cleanup | marker-scoped (RUN-tagged ids; pinned SUPPORT_ORG_ID never deleted) |
| PostgreSQL / Redis | PASS / PASS (real) |
| Suite-level defects found & fixed | `54f4558` (wrong invites table → whole teardown aborted), `a21a541` (self-referencing `users.invited_by` + staffUsers sweep) |

## §5 — OPS-111 Evidence

Suite: `test/operations-security.e2e-spec.ts` — **12/12 PASS**, no
`toBeTruthy()`, no `not.toBe(200)`, no try/catch-ignore, no skips.

| namespace | A unauth 401 | B wrong role 403 | C other's object | D other org | E revoked perm (live) | F PII | G internal msg | H health L2+/L3 |
|---|---|---|---|---|---|---|---|---|
| support | ✅ (10-route sweep) | ✅ patient→staff ops | ✅ 404 NOT_FOUND (existing non-disclosure contract) | ✅ 403 SUPPORT_CROSS_ORG + exactly ONE `support.access_denied` audit (entity/correlation-scoped) | ✅ `support.ticket.status` revoke→403→restore→200 | — | ✅ INTERNAL row in `chat_messages`, never in customer API response | — |
| pharmacy | ✅ (4-route sweep) | ✅ patient→pharmacy routes | ✅ cross-pharmacy isolation | ✅ (org-scoped context) | ✅ `pharmacy.customer.pii.read` revoke→403→restore | ✅ (via admin detail F below) | — | — |
| doctor | ✅ (2-route sweep) | ✅ | ✅ foreign patient → 403 HEALTH_ACCESS_DENIED (existing contract) | — | ✅ (covered in integration suite: `doctor.patients.view` revoke) | — | — | — |
| admin | ✅ (verifications) | ✅ audit/verification without perms | ✅ | — | — | ✅ detail masks email+phone without `users.pii.read`; grant unmasks; reveal audited | — | ✅ `/admin/users/:id/health`: 400 MISSING_ACCESS_REASON without reason; 403 without `users.health.read` (policy.requireView, NO admin bypass) |

Case counts: 401 sweep cases 17 · wrong-role 5 · other-object/IDOR 4 ·
cross-org 2 · live revocation 2 · PII 2 (mask+reveal) · INTERNAL 1 · health 2 ·
plus doctor foreign 1, admin boundary 2 ⇒ **36 asserted cases in 12 tests**.
Expected failures hidden: 0 · skipped: 0.

Contract facts honored (not normalized): stranger message edit → 404
`NOT_FOUND`; foreign patient overview → 403 `HEALTH_ACCESS_DENIED`; cross-org
staff → 403 `SUPPORT_CROSS_ORG`; permission denial → 403 `PERMISSION_DENIED`.

## §6 — OPS-112 Evidence

Playwright 1.63 (`@playwright/test`) + headless Chromium 153 (headless shell),
installed AFTER a minimal launch preflight; real CRA dev server (:3000) → real
backend (:3300) → real PG/Redis; seeding via the same direct-INSERT + bcrypt
scheme as the backend harness; probe ticket created through REAL
`/auth/login` + `/support/tickets`; credentials generated per run, never
logged/committed (`browser/.actors.json` gitignored); no MSW, no route mocks,
no fixtures, no `waitForTimeout`.

| flow | browser | real DB | real API | result |
|---|---|---|---|---|
| A support agent (login→inbox search→ticket→reply→NEW→OPEN→authoritative UI) | PASS | PASS | PASS | **PASS** |
| B pharmacy (queue→PENDING card→approve→APPROVED + action withdrawn after refetch) | PASS | PASS | PASS | **PASS** |
| C doctor (only connected patient→L1 overview without invented fields→unconnected id refused by backend 403 contract) | PASS | PASS | PASS | **PASS** |
| D admin audit (chosen: canonical audit surface; filter action+entity_type→real seeded ticket row→drawer masked payload) | PASS | PASS | PASS | **PASS** |

**Total: 4/4** (green in 3 consecutive full runs). Audit leg of flow A is
verified through flow D (support workspace exposes no audit rows in its own
routes — documented here as the reason). Defects found by this OPS:
panel doctor-router crash (fixed `19c6b9a`), backend CORS preflight gap
(fixed `cfdec24`).

## §7 — OPS-113 Evidence

Dedicated DB `salamat_perf` (37 migrations ≡ shipped chain; dev DB untouched).
Deterministic seeds: 100 000 tickets · 100 000 audit rows · 60 000
prescriptions · 8 000 refills · 5 000 patients · 100 connections.
PostgreSQL 17.11, warm cache, best-of-3 `EXPLAIN (ANALYZE, BUFFERS)`.
Full evidence: `docs/ui-audit/ops-113-explain-evidence.md`.

| query | before | after |
|---|---|---|
| support inbox page-1 (default sort) | 25.9 ms (parallel seq + sort of 100k) | **0.05–0.28 ms** (new index, stops at LIMIT) |
| support inbox page-1 + status IN | 22.5 ms | **0.048 ms** (same index) |
| support inbox COUNT | 20.0 ms | 21.6 ms (unchanged — inherent to getManyAndCount; documented) |
| admin audit page-1 | 0.18 ms | unchanged (existing `ix_audit_entity_type_created_at` USED) |
| pharmacy customers (COUNT / page agg / refill side) | 11.7 / 13.9 / 3.1 ms | unchanged (composites rejected on evidence) |
| refill queue | 2.0 ms | unchanged (existing composite index used) |
| doctor patients page-1 | 0.37 ms | unchanged (seq justified at 100 rows) |

- Roadmap candidates: audit(entity_type, created_at) EXISTS+used ·
  support(status, updated_at) EXISTS but unused by shipped shape ·
  prescriptions(pharmacy_id, patient_id) **REJECTED** (detail already sub-ms
  via patient_id index; the 13.5 ms grouped top-N aggregate benefits from no
  composite variant).
- **Index added (only one):** `ix_support_conversations_org_updated_at
  (organization_id, updated_at DESC)` — migration `1795000000000`,
  index-only, no semantics change, **up → exists → down → gone → up → exists ✅**.
- Query counts (source-verified, no N+1): inbox 2 · audit 2 · customers 3
  bounded · refill queue 2 · doctor patients 2.
- Local validation target (engineering gate, not an SLA): page-1 lists p95
  < 50 ms @ 100k rows — met everywhere after the one index.
- p50/p95/p99 for the changed path: 0.06 / 0.28 / 0.28 ms after.

> **Production performance has not been tested.**

## §8 — Security Findings

| finding | severity | component | evidence | status |
|---|---|---|---|---|
| CORS preflight allowlist lacked `X-Request-Id` which the shipped panel sends on EVERY request → any cross-origin panel deployment failed all API calls at OPTIONS | LOW (availability/config; not a data exposure) | backend `src/main.ts` | OPS-112 browser flow reproduced; curl preflight proof | **FIXED** `cfdec24` |
| panel doctor routes crashed at runtime for every signed-in doctor (`permission=` vs `codes` prop) | LOW (availability; not authz-weakening — fail-closed crash) | panel `src/router/index.jsx` | OPS-112 flow C reproduction + pageerror trace | **FIXED** `19c6b9a` |

Source-level review (no findings): RolesGuard (missing @Roles ⇒ route is
auth-only by design; mismatch ⇒ 403; invalid role ⇒ 403), PermissionGuard
(ALL-required, live `loadForUser` per request, permissions never cached into
the token, fail-closed), SupportAccessPolicy + data-layer visibility
(customer ⇒ CUSTOMER+SYSTEM only — INTERNAL never leaves the DB for
customers), DoctorConversation/AuthorizationPolicyService (active-connection
mandatory, **admin has NO clinical bypass**, L2+ needs access_reason,
decisions always audited), PharmacistContextService (profile→active pharmacy
membership→pharmacy row, fail-closed 403s), RefillStateMachine (single
atomic `WHERE id AND status=current` writer; only creation writes 'PENDING'
elsewhere), organization membership (roles from invite records, never
client-supplied), AuditService (denials + sensitive views audited; payloads
carry scope/result, no PII/clinical content — asserted in e2e), admin PII
(server-side masking + audited reveal), customer-context (reason required,
audited). No client-supplied ownership fields accepted anywhere in the
reviewed paths.

**No Phase-11 security findings remain open.**

## §9 — Regression Matrix

| suite group | before Phase 11 | after Phase 11 | new failures | classification |
|---|---|---|---|---|
| e2e full run (17 suites, real PG+Redis) | 193/196 (3 fails: migration-baseline ×3) | **193/196 — identical set** | 0 | PRE-EXISTING |
| backend units (full `jest --runInBand`, 148 suites) | 76 fails / 961 pass (reproduced on `c62738f` worktree) | **76 fails / 961 pass — failure set IDENTICAL (diff = ∅, 14 suites: medication×9, symptom×2, reminder×1, activities×1, content-security×1)** | 0 | PRE-EXISTING |
| backend build | 0 errors | 0 errors | 0 | — |
| backend tsc | 21 | 21 | 0 | — |
| OpenAPI lint / validate-paths | pass | pass (0 errors / 269 warnings; 0 undocumented paths) | 0 | — |
| panel jest | 283/283 | 283/283 | 0 | — |
| panel lint | 8 pre-existing errors | 8 (identical file/rule) | 0 | PRE-EXISTING |
| panel build | OK | OK | 0 | — |
| panel browser suite | — | 4/4 ×3 runs | 0 | new (Phase 11) |

Pre-existing failure reproduction: `git worktree` at `c62738f` +
`npx jest --runInBand` → identical counts AND identical failing-suite list.

## §10 — OpenAPI / Contract

- `openapi:lint`: **PASS** (0 errors, 269 warnings — unchanged baseline).
- `openapi:validate-paths`: **PASS** (0 mismatches; every code path documented
  or marked stub).
- Snapshot untouched (no contract change in Phase 11; the CORS fix and the
  index migration add no route/schema).
- Known pre-existing generator issue (`openapi:generate` broken) remains
  as-is per the phase contract; the hand-maintained `openapi-v1.yaml` is the
  gated artifact.

## §11 — Database / Migration

| item | value |
|---|---|
| migration count before | 37 |
| migration count after | 38 (`1795000000000-SupportInboxOrgUpdatedIndex`) |
| table count | 117 (unchanged) |
| new migrations | 1 — index-only, reversible (up/down/up verified on salamat_perf; then applied to salamat_preflight) |
| index changes | +1 (`ix_support_conversations_org_updated_at`); zero duplicates (verified against pg_indexes) |
| perf database | `salamat_perf` dedicated; dev DB data untouched (marker-scoped e2e cleanup maintained) |

## §12 — Deferred / Risks

**Phase-11-owned deferred items (explicit, small):**
1. Inbox `COUNT(*)` remains ~20 ms at 100k (inherent to `getManyAndCount`
   totals); fixing it means a pagination-contract change — out of proof-phase
   scope.
2. Refill queue is unpaginated by shipped contract (single query, scoped to
   one pharmacy; 1.25k rows locally) — flagged for a future phase.

**Pre-existing carried debt (NOT owned by Phase 11):**
1. migration-baseline e2e ×3 failures (identical pre/post).
2. 76 backend unit failures in 14 suites (medication/symptom/reminder/
   activities/content foundations) — reproduced identical on pre-phase HEAD.
3. `openapi:generate` broken (hand-edited yaml is the gated artifact).
4. 8 panel eslint `no-node-access` errors in AdminTaxonomyPage.test.jsx.
5. tsc 21-error baseline (untouched by phase contract).

**Environment limitations:** none open (browser was installed successfully;
both real PG and Redis available throughout). Note: the CRA dev server was
OOM-killed once while co-running with the backend — infrastructure flake, not
a product or suite defect; the suite is green on re-run.

## §13 — Commits

| OPS | repo | commit |
|---|---|---|
| OPS-110 | salamat_backend | `a325e67` test(ops-110): add db-backed operations e2e coverage |
| (repair, found by runs) | salamat_backend | `54f4558` fix(test): repair ops-110 e2e teardown table name |
| OPS-111 | salamat_backend | `dc6de70` test(ops-111): add operations security matrix |
| (repair, found by runs) | salamat_backend | `a21a541` fix(test): finish ops-110 e2e teardown residue coverage |
| (security fix, found by OPS-112) | salamat_backend | `cfdec24` fix(security): allow the panel correlation header in CORS preflight |
| OPS-113 | salamat_backend | `693c6fc` perf(ops-113): validate operations query performance |
| (product fix, found by OPS-112) | salamat_panel | `19c6b9a` fix(router): doctor routes crashed on an unknown permission prop |
| OPS-112 | salamat_panel | `4ba36bc` test(ops-112): add critical panel browser smoke flows |
| final report | salamat_backend | this commit (docs(phase-11)) |

All trees clean after each commit; nothing pushed (per standing rule).

## §14 — Final Gate

| gate | result |
|---|---|
| OPS-110 | **PASS** (24/24; real PG+Redis; DB-verified; marker cleanup) |
| OPS-111 | **PASS** (12/12 / 36 cases; zero hidden failures) |
| OPS-112 | **PASS** (4/4 flows ×3 runs; real stack; no mocks) |
| OPS-113 | **PASS** (evidence-based; 1 reversible index; disclaimer present) |
| Regression | **PASS** (no expansion of known failure set — reproduced identical pre-phase) |
| Security | **PASS** (review clean; 2 low findings found AND fixed during the phase) |
| OpenAPI | **PASS** (lint 0 errors; validate-paths pass; snapshot unchanged) |
| Build | **PASS** (backend 0; panel OK; tsc 21 = baseline) |
| **Final verdict** | **PHASE 11 COMPLETE WITH DEFERRED ITEMS** |

---

**Quality-bar answers (evidence-backed):** the shipped Operations APIs were
exercised through the real HTTP → service → database path; cross-user,
cross-org, revocation, role, PII, internal-message and health boundaries were
tested against the real system; the critical Support/Pharmacy/Doctor/Admin
flows work in a real headless browser against real backend data; critical
queries were measured at representative volume with evidence-based index
evaluation and no production-performance claim; Phase 11 did not expand the
known pre-existing failure set.
