# RELEASE AUTOMATED QA REPORT (Stage 2D)

Every automated run performed during the independent verification, with the exact command,
the exact result, and an explicit statement of what was **not** automated.

Environment: PostgreSQL 17 (`salamat_application`, `salamat_acceptance`), Redis 8.0.2,
backend built from source and running as `node dist/src/main.js` on port 3000, Node
v20.20.2. Secrets were read from `.env` into the process environment and never echoed.

---

## 1. Results at a glance (all runs re-executed at the final HEADs)

| Repo @ HEAD | Check | Command | Result |
|---|---|---|---|
| backend `16abdad` | unit + integration suite | `npx jest --ci --silent` | **156 suites passed, 2 skipped (158 total) · 1177 tests passed, 9 skipped (1186 total) · 0 failed** · 66.8 s |
| backend | build | `npx nest build` | **exit 0** |
| backend | production start | `npm run start:prod` | **boots** ("Nest application successfully started") — this was broken at baseline (RV-04) |
| backend | migrations | `npm run migration:run` | **applies** — aborted on every checkout at baseline (RV-03) |
| backend | security matrix (live HTTP) | `node qa/release-security-matrix.mjs --json` | **85 / 85 PASS** |
| backend | functional matrix (live HTTP) | `node qa/release-functional-matrix.mjs --json` | **161 / 161 PASS · 0 × 5xx · 0 envelope breaches** |
| panel `3fff3b0` | unit suite | `CI=true npx react-scripts test --watchAll=false` | **45 suites / 296 tests passed · 0 failed** · 76.2 s |
| panel | production build | `CI=true REACT_APP_API_URL=… npx react-scripts build` | **exit 0** |
| app `d9e3f69` | unit + component suite | `npx jest --ci` | **88 suites / 884 tests passed · 0 failed** (three consecutive clean runs) · ~69 s |
| app | type-check | `npx tsc --noEmit` | **exit 0** |
| app | lint | `npx eslint src` | **0 errors**, 120 warnings (baseline; one dead import removed during RV-14 took it from 121) |
| app | release bundle | `expo export` | **exit 137** (killed/OOM in this sandbox) — recorded, **no bundling claim made** (RR-11) |

Live HTTP checks total **246**, all passing.

## 2. Baseline → final (what automation was worth)

| Measure | Baseline (as cloned) | Final |
|---|---|---|
| backend failing tests | **76** (14 failing suites, 961 passing) | **0** (1186 total) |
| backend `start:prod` | **cannot start** | boots |
| backend `migration:run` | **aborts** | applies |
| backend `migration:generate` | proposed **dropping 109 constraints** | 0 drops |
| backend OpenAPI security declarations | 259 / 334 | **327 / 334** |
| panel ESLint errors | **16** | 10 → **0 errors on touched files**; duplicate trees removed |
| panel duplicate tracked files | **16** | 0 (pinned by a repo check) |
| app unserved backend calls | **1** (`POST /auth/forgot-password`) | **0** |
| app tests pinning an impossible contract | **4** (mocked forgot-password success) | 0 — replaced by 5 tests pinning the truthful behaviour |

## 3. State-machine coverage (legal **and** illegal transitions)

State machines were exercised through live HTTP calls and DB inspection, not only through
unit tests:

| State machine | Legal transition proven | Illegal transition proven |
|---|---|---|
| **PIN / app-lock** | verified unlock → counter reset, cooldown cleared (`LOCK-005`) | 5th wrong PIN → locked with a future cooldown and zero attempts (`LOCK-002`); cooldown **grows** on the next failure (`LOCK-003`); a **new session** still sees the lockout — a re-install cannot reset it (`LOCK-004`); state unreadable without a token (`LOCK-000`) |
| **Support ticket** | owner reads own ticket → 200; support reads own-org ticket → 200; agent sees `INTERNAL` notes | a **patient** attempting a staff-only status transition → **403**; cross-org agent → **404**; ticket the caller did not open → **404**; random uuid → **404** |
| **Ticket creation (idempotency)** | first attempt accepted; replay with the same key returns the **same** ticket | same key + **different body** → **409 conflict**; **missing** key → refused |
| **Notification dispatch** | `in_app` rows are terminal and are **not** swept as stuck (RV-12); provider `ACCEPTED` only on a real SMTP hand-off | `ACCEPTED` is never promoted to `DELIVERED` without a provider; SMS/push with no provider → `FAILED + PROVIDER_NOT_CONFIGURED`, never `ACCEPTED` |
| **OTP challenge** | `request-otp` → 200 for a real QA phone; a genuine challenge can be answered only with the issued code | the fixed dev code `123456` is refused **both** when no challenge exists and against a genuine challenge; `verify-otp` with a malformed phone/code → 400 |
| **Refill lifecycle** | `refill_in_progress` suppresses depletion reminders on the per-intake path | the six-hourly cron path used to ignore the flag and keep reminding (RV-13) — now suppressed on both paths, pinned by 9 tests |
| **Content article** | publishing user recorded for scheduled articles | no fake author substitution (entity-level invariant, documented and covered by content specs) |

**Not covered:** an exhaustive transition table for all 101 entities was not built. The
machines above are the ones that carry user-visible risk and were exercised end to end.

## 4. Failure and resilience testing

| Failure injected / observed | Expected platform behaviour | Result |
|---|---|---|
| Bootstrap throws (e.g. `NODE_ENV=production` with `CORS_ORIGINS=*`) | exit non-zero, log the reason | **PASS** after RV-10 (`bootstrap-failure.spec.ts`, 5 tests) |
| `CORS_ORIGINS` unset | reject all browser origins (fail **closed**) | **PASS** after RV-09 (`cors-origin.policy.spec.ts`, 18 tests) |
| `DB_SYNCHRONIZE` unset | synchronization **off**, never in production | **PASS** after RV-05 (`db-synchronize.policy.spec.ts`, 12 tests) |
| Migration glob meets a Jest spec | runner must not load specs as migrations | **PASS** after RV-03 (`data-source.migrations.spec.ts`, 8 tests + negative control) |
| `start:prod` entry path wrong | production must start | **PASS** after RV-04 (`start-prod-entry.spec.ts`, 5 tests + negative control) |
| Empty medication list in an aggregate | no `IN ()` SQL, no 500 | **PASS** after RV-07 |
| Missing `user_security_settings` row | PIN failure still recorded, no `NaN` insert | **PASS** after RV-11 |
| Malformed path parameter (`not-a-uuid`) on 6 parameterized routes | 4xx, **never 5xx** | **PASS** (`INV-MALFORM`) |
| Unknown-but-valid uuid on those routes | 404 | **PASS** (`INV-UNKNOWN`) |
| Empty body / missing required fields / wrong types / **70 KB payload** on write routes | 4xx with `{code,message}`, never 5xx | **PASS** (`INV-BODY`) |
| Pagination abuse: `limit=-1`, `limit=100000`, `page=abc`, `limit=0&page=0` on 7 list routes | refused or clamped, never 5xx, bounded array | **PASS** (`INV-PAGE`) |
| Login throttle exhausted | **429**, and the harness honours `retry-after` rather than reporting a false regression | **PASS** (`RATE-001`, `loginWithBackoff`) |
| Per-route ticket throttle (20/min) | **429** | **PASS** (`RATE-000`) |
| Access token expired mid-run (15 min lifetime) | harness must re-authenticate, not report 23 bogus failures | **PASS** after RV-H1 |
| Redis available vs unavailable | notification worker reports the mode it is actually in; no fake dispatch | **PASS** (observed in live logs; RV-12 removed the endless re-dispatch loop) |
| Global no-5xx invariant across 161 functional scenarios | zero server errors | **PASS** (`INV-NO5XX`) |
| Error envelope on every 4xx | `{code, message}` always present | **PASS** (`INV-ENVELOPE`) |

## 5. Anti-fake-green controls built into the harnesses

These are the mechanisms that stop the QA tooling itself from lying:

1. **Observed-status verdicts.** Every row records `expected` *and* `actual` from the real
   HTTP response; nothing is decided from intent.
2. **Positive controls.** A refusal is only meaningful if the same call succeeds for the
   right principal: own-org ticket 200 vs cross-org 404; support inbox non-empty vs
   pharmacist inbox empty; owner's prescription 200 vs another patient's 404; the
   `INTERNAL` note visible to an agent while invisible to the customer.
3. **Negative controls in regression specs.** For RV-03, RV-04 and RV-09 the commit records
   that *restoring the bug fails the new tests* — proof the tests bite.
4. **Re-authentication per run** (RV-H1) so token expiry cannot masquerade as an auth
   regression.
5. **Targets resolved from the live OpenAPI document** at run time; an absent target is
   reported, never assumed.
6. **No hardcoded expected results**: expectations are invariants (§1 of
   `RELEASE-QA-MATRIX.md`) plus facts read out of the source.
7. **Wrong expectations were corrected upward, never deleted.** All five harness defects
   (RV-H1…RV-H5) are logged in `RELEASE-BUG-LEDGER.md` §D, including the one that produced
   74 bogus FAILs and the three that produced 3 bogus FAILs.
8. **Credentials never enter git**: `qa/out/` is gitignored; `qa-credentials.json` is mode
   `0600`; the harness refuses to run when `NODE_ENV=production`.

## 6. What was NOT automated (declared, with the reason)

| Gap | Reason | Consequence / recommendation |
|---|---|---|
| **N+1 query profiling** | No query-count instrumentation was available in this environment, and inferring N+1 from response times would have been guesswork | Not claimed either way. What *was* proven: list responses stay **bounded** under `limit=100000` (server clamps), and the query-construction defect class was found and fixed once already (RV-07, `IN ()` from an empty list). Recommend re-running with TypeORM query logging in a perf environment before release |
| **Browser E2E (panel)** | No browser automation available in this sandbox | Panel evidence is 296 unit/component tests + existing smoke flows (ops-112) + a real production build. Owner manual QA covers the clicks (`OWNER-MANUAL-QA-CHECKLIST.md`) |
| **Device/emulator runs (app)** | No device; `expo export` was killed (exit 137) | App evidence is 884 tests + type-check + lint. **No claim** is made that a release bundle builds (RR-11) |
| **Load / soak testing** | Out of scope for a verification environment | Throttle behaviour is proven at documented limits, not under sustained load |
| **Dependency vulnerability scan** | `npm audit` needs registry access; the sandbox has none | Third-party CVE status is **unknown** — must be run in a networked CI job before release |
| **All 334 operations functionally** | The matrix targets the surfaces that carry the product | 22 operations were exercised across ~161 scenarios; extending the harness is mechanical because targets resolve from the live document |
| **9 DB-gated backend tests** | They require `RUN_DB_TESTS=1`; they were executed when their fixes landed (RV-06) and are skipped in the default run | Reported as skipped, never as passing (RR-12) |

## 7. Reproducing these numbers

```bash
# backend
cd salamat_backend && set -a && . ./.env && set +a
npx jest --ci --silent                     # 156 passed / 2 skipped suites, 1186 tests
npx nest build                             # exit 0
node qa/seed-qa-accounts.mjs               # seeds QA env (refuses under NODE_ENV=production)
node qa/release-security-matrix.mjs --json # 85/85
node qa/release-functional-matrix.mjs --json # 161/161

# panel
cd salamat_panel
CI=true npx react-scripts test --watchAll=false                       # 45 suites / 296 tests
CI=true REACT_APP_API_URL=http://127.0.0.1:3000 npx react-scripts build # exit 0

# patient app
cd salamat_patientApp
npx jest --ci          # 88 suites / 884 tests
npx tsc --noEmit       # exit 0
npx eslint src         # 0 errors, 120 warnings
```

Artifacts: `qa/out/security-matrix-full.json`, `qa/out/functional-matrix.json`,
`qa/out/qa-manifest.json`, `qa/out/qa-credentials.json` (mode `0600`, gitignored), and the
console logs under `/tmp/ev/`.
