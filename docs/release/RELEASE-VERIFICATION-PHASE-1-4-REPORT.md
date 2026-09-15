# RELEASE VERIFICATION — PHASES 1–4 FINAL REPORT

**Engagement:** Independent YARA Full-Platform Release Verification
**Date:** 2026-09-16
**Scope:** `salamat_backend`, `salamat_panel`, `salamat_patientApp` (clones of `github.com/ho3ain`)
**Stages executed:** 0 (preflight) → 1 (audit) → 2 (automated QA + security) → 3 (truthfulness) → 4 (temp QA environment), continuously, without stopping for approval.

---

## VERDICT

# READY_FOR_OWNER_MANUAL_QA_WITH_DEFERRED_ITEMS

Exactly one verdict is issued, as required. It is **not** `READY_FOR_OWNER_MANUAL_QA`
(unqualified) because six items below need an owner decision or an owner credential before
the patient app and outbound delivery can be exercised; it is **not**
`NOT_READY_FOR_OWNER_MANUAL_QA` because every P0 and P1 code defect found was fixed,
regression-tested and re-verified, all three repositories are green, and 246 live checks
against the real stack pass. It is **not** `BLOCKED_ENVIRONMENT`: the environment ran a real
PostgreSQL 17, real Redis 8.0.2 and a real backend throughout.

**Owner manual QA can start now** with `OWNER-MANUAL-QA-CHECKLIST.md` — panel and API
sections immediately; patient-app section F after the one decision in
`TEMP-QA-ACCESS.md` §6 (real SMS provider, or the env-gated dev-login in a dev build).

---

## 1. Evidence summary

| Layer | Check | Result |
|---|---|---|
| Backend | unit + integration suite (`npx jest --ci`) | **156 suites passed, 2 skipped · 1177 tests passed, 9 skipped (1186) · 0 failed** |
| Backend | `npx nest build` | **exit 0** |
| Backend | `npm run start:prod` | **boots** (was broken at baseline — RV-04) |
| Backend | `npm run migration:run` | **applies** (aborted on every checkout at baseline — RV-03) |
| Backend | `migration:generate` against a migrated DB | **0** proposed drops (proposed **109** at baseline — RV-02, P0) |
| Backend | security matrix, live HTTP | **85 / 85 PASS** |
| Backend | functional matrix, live HTTP | **161 / 161 PASS · 0 × 5xx · 0 error-envelope breaches** |
| Panel | unit suite | **45 suites / 296 tests passed** |
| Panel | production build | **exit 0** |
| Panel | repo integrity check (case collisions) | **4 / 4 pass** (16 duplicate files removed — RV-08) |
| Patient app | unit + component suite | **88 suites / 884 tests passed** (three consecutive clean runs) |
| Patient app | `tsc --noEmit` | **exit 0** |
| Patient app | `eslint src` | **0 errors**, 120 warnings (baseline) |
| Contract | live OpenAPI ↔ runtime route map | **1:1 — 334 operations both sides**, 0 undocumented, 0 phantom |
| Contract | panel registry (114 `{method,path}` declarations) | **114 / 114 served**, 0 mismatches |
| Contract | patient-app calls (100 extracted) | **99 / 99 served** after the one unserved call was removed, 0 mismatches |
| Truthfulness | production-code sweep across 3 repos | **100 hits, 0 production fakes** |
| QA environment | 10 accounts × login + `/auth/me` role | **10 / 10 authenticate, 10 / 10 roles agree** |
| QA environment | isolation + internal-note privacy | **verified** (owner 200 no-note · same-org agent 200 with note · other patient 404 · other org 404) |

## 2. Stage 0 — preflight baselines

Measured, not assumed. Four baselines were **hard release blockers**: a production start
command that could not find its own entrypoint, a migration runner that aborted on every
checkout, a red backend suite (14 failing suites / 76 failing tests), and 16 panel files
tracked twice under case-differing paths. OpenAPI declared a security requirement on only
259 of 334 operations. All of these were repaired during Stage 2.

## 3. Stage 1 — independent audit

Deliverables: `RELEASE-AUDIT-REPORT.md`, `RELEASE-PLATFORM-INVENTORY.md`,
`RELEASE-ROUTE-MATRIX.md`, `RELEASE-API-CONTRACT-MATRIX.md`, `RELEASE-RISK-REGISTER.md`.

Phases 1–12 were treated strictly as **claims**. That stance paid for itself immediately:
the panel's tip commit was titled `phase 12 ok` and directly underneath it sat 16
case-duplicated tracked files with the router importing both spellings. The backend suite
was red despite phase reports describing finished work. The Patient App — which predates the
operations roadmap — received a full fresh audit: 86 named routes, 12 navigators, 75
screens, an OTP-only login model, and one P1 dead end (forgot-password) that its own unit
tests had masked by mocking a nonexistent backend route to succeed.

Inventory highlights: 76 controllers, 213 services, 34 modules, 101 entities, 39
migrations, 88 `@UseGuards` sites, 42 `@RequirePermissions` sites, 100 `@Roles` sites,
0 `@Public` sites, 32 `@Throttle` sites, 534 audit touch-points. Live API: **272 paths /
334 operations**, mounted at the **root** (no `/api` prefix; Swagger only at `/api/docs`).

## 4. Stage 2 — automated QA and security

Deliverables: `RELEASE-QA-MATRIX.md`, `RELEASE-SECURITY-REPORT.md`,
`RELEASE-BUG-LEDGER.md`, `RELEASE-AUTOMATED-QA-REPORT.md`.

**246 live HTTP checks pass** (85 security + 161 functional) against a running backend with
real PostgreSQL and Redis, real JWTs and real bcrypt credentials. Security coverage:
authentication (27), RBAC (17), organization isolation (11), IDOR (14), internal-note
privacy (4), idempotency (4), rate limiting (2), server-enforced PIN lockout (6).
Functional coverage: invariant batteries (no-token, forged, wrong-role, other-owner,
unknown id, malformed id, bad/empty/wrong-typed/70 KB bodies, pagination abuse, JSON on
2xx, `{code,message}` on every 4xx, **no 5xx anywhere**) across auth, OTP, support, admin,
medication, prescriptions, refills, doctor, notifications, content and app-lock — plus
endpoint facts read out of the source rather than guessed.

**17 product defects were fixed** (1 × P0, 7 × P1, 8 × P2, 1 × P3) and **5 QA-harness
defects** were fixed and logged, including one that produced 74 bogus FAILs (an
argument-order mistake) and three wrong expectations that were each replaced by a
**stricter** assertion rather than deleted. No assertion was weakened, skipped or deleted
anywhere in this engagement; the red backend baseline was repaired by aligning drifted specs
to the real contract and strengthening several.

## 5. Stage 3 — truthfulness

Deliverable: `RELEASE-TRUTHFULNESS-AUDIT.md`.

**Zero production fakes.** 100 production-code hits across the three repositories were each
classified: ~76 are comments documenting the *absence* of a fake, 10 are env-gated
development doors (verified closed), 9 are `Math.random()` used for **non-secret**
identifiers (every real secret uses a CSPRNG), 12 are truthful `NOT_IMPLEMENTED` paths, and
3 are comments that *reject* hardcoding.

Provider truthfulness was verified in source **and** live: SMS returns
`FAILED + PROVIDER_NOT_CONFIGURED` (never `ACCEPTED`), push returns
`FAILED + NO_ACTIVE_DEVICES` or `PROVIDER_NOT_CONFIGURED`, email returns `ACCEPTED` **only**
on a real SMTP hand-off and never promotes it to `DELIVERED`, and OTP codes come from
`crypto.randomInt`, are bcrypt-hashed, are never logged and never appear in a response.

Two real fakes existed and are gone: the patient app's promised recovery email (RV-14,
fixed in this engagement) and the provider stubs that once fabricated message ids and
reported `ACCEPTED` (repaired upstream, re-verified here).

## 6. Stage 4 — temporary QA environment

Deliverables: `OWNER-MANUAL-QA-CHECKLIST.md` (66 tests across 9 sections),
`TEST-ACCOUNTS-AND-DATA.md`, `TEMP-QA-ACCESS.md`, `RELEASE-TEST-ENVIRONMENT-REPORT.md`.

Ten DB-backed accounts across **two** organizations covering all six real product roles,
env-gated with a hard production refusal, auditable, expiring
(**2026-09-22T21:21:48Z**), cleanly removable (`--cleanup`), no hardcoded bypass, and
**no secret in git** (`qa/out/` gitignored, credentials mode `0600`). Seeded: 2 orgs, 10
users, 1 pharmacy, 2 tickets, 2 `INTERNAL` notes, 2 prescriptions, 3 notifications, 2
support categories. All ten accounts were then **verified to work** over HTTP and their
cross-account isolation was proven, including the decisive internal-note privacy contrast.

## 7. Deferred items (the reason the verdict is qualified)

| # | Item | Sev | Owner action |
|---|---|---|---|
| 1 | **No outbound provider configured** — OTP is generated, hashed and **not delivered**, so patient-app login cannot be completed (RR-01) | **P1** | Provide SMS credentials (option A) **or** use the env-gated dev-login in a dev build (option B). See `TEMP-QA-ACCESS.md` §6 |
| 2 | **GitHub token exposed in the first message of this engagement is compromised** (RR-15) | **P1** | **Revoke it.** It was never written into any git config, credential store or file in this workspace |
| 3 | **No self-service recovery path** for a patient who loses their phone number — the app is OTP-only while the backend also accepts email+password (RR-04, RR-16) | P2 | Product decision: add password login to the app, or build a real reset flow with a real email provider |
| 4 | **Three surfaces seeded empty** — refill requests, care-network connections, content articles (RR-02) | P2 | Run checklist `DATA-001…003` (this also tests the creation flows) |
| 5 | **Release bundling unverified** — `expo export` exited 137 in this sandbox (RR-11) | P2 | Run the export in a normal-capacity CI job |
| 6 | **No browser/device E2E and no dependency CVE scan** (RR-03; audit §10) | P2 | Manual QA covers the clicks; run `npm audit` in a networked CI job |
| 7 | Platform-admin carries **no org scope by design** — one compromised admin crosses every tenant (RR-14) | P2 (accepted) | Keep admin accounts few and review the audit log |
| 8 | Panel contract **snapshot drift** (273 vs 272 paths; phantom `/communication`), the dead `/communication` surface, and **0/334** operations documenting `401` (RR-05, RR-06, RR-07) | P3 | Regenerate the snapshot; implement or remove `/communication`; document 401 responses |
| 9 | `Math.random()` for non-secret ids (7 sites), one unreproduced app test flake, 9 DB-gated skipped tests, 120 app lint warnings, dev-login sessions not distinguishable in audit (RR-08…RR-13) | P3 | Hygiene backlog |

## 8. Final repository state

| Repo | Branch | Code HEAD | Working tree | Pushed? |
|---|---|---|---|---|
| `salamat_backend` | `main` | **`16abdad`** (functional matrix harness) + one docs commit on top containing this `docs/release/` set | clean | **no** |
| `salamat_panel` | `main` | **`3fff3b0`** | clean | **no** |
| `salamat_patientApp` | `main` | **`d9e3f69`** | clean | **no** |

Nothing was pushed to any remote and no remote branch was altered, per the engagement
constraints. Commits were kept logically separate: 18 backend verification commits
(fixes, then the QA harnesses, then the docs), 1 panel commit, 1 app commit.

## 9. Artifact index

| Path | Contents |
|---|---|
| `salamat_backend/docs/release/` | all 15 documents of this engagement (this file included) |
| `salamat_backend/qa/out/security-matrix-full.json` | 85 security checks with expected/actual/evidence per row |
| `salamat_backend/qa/out/functional-matrix.json` | 161 functional checks, 5xx offenders (none), envelope breaches (none) |
| `salamat_backend/qa/out/qa-manifest.json` | run id, expiry, base URL, every seeded id |
| `salamat_backend/qa/out/qa-credentials.json` | mode `0600`, gitignored — shared run password + sessions |
| `/tmp/ev/` | OpenAPI snapshots (two identical fetches), inventories, contract extracts, account-verification results, stage-3 sweep hits, harness console logs |

## 10. Statement of method

Previous phase reports were treated as claims and re-derived from evidence. Nothing was
invented: no backend contract, no frontend behaviour, no data, no provider, no delivery. No
test was weakened, no assertion deleted, no failing test silently skipped, and no check was
marked PASS without an observed response. Where the auditor was wrong — an imagined `/api`
prefix, a stale-token wall of 401s, an argument-order bug that produced 74 bogus failures,
three wrong expectations, and one isolation probe that misread an owner reading their own
ticket — the error is recorded in the deliverables next to the correction, because a
verification report that hides the auditor's mistakes is not worth reading.

Fixes were the smallest safe change in scope, each with a regression test and a re-run; no
product scope was expanded, nothing was redesigned, and no Phase 13 work was started.
