# RELEASE AUDIT REPORT — YARA Full Platform (Stage 1)

**Engagement:** Independent YARA Full-Platform Release Verification
**Auditor:** Release Verification Agent (independent of the phase 1–12 delivery team)
**Date of audit:** 2026-09-16
**Repositories audited (local clones of `github.com/ho3ain`):**

| Repo | Baseline HEAD (as cloned) | HEAD after verification work | Branch | Working tree |
|---|---|---|---|---|
| `salamat_backend` | `9094d91`^ (upstream tip before verification commits) | `f2175bc` | `main` | clean |
| `salamat_panel` | `89b9bbc` ("phase 12 ok") | `3fff3b0` | `main` | clean |
| `salamat_patientApp` | `58dac8e` | `d9e3f69` | `main` | clean |

Nothing was pushed to any remote; no remote branch was altered.

---

## 1. Mandate and stance

The instruction was explicit: **phases 1–12 are CLAIMS, not proof.** They were the
*Operations Panel* roadmap. The Patient App predates that roadmap and had never been
audited against it, so it received a **fresh, full, independent audit** rather than a
delta review.

Every statement in this report is backed by one of:

* a command that was run in this workspace (test suites, builds, type-checks, lints),
* an HTTP response observed from a **live backend** talking to a **real PostgreSQL 17**
  and **real Redis 8.0.2**,
* a database query against the live schema, or
* a static reading of the source at the recorded HEAD.

No phase report, changelog or commit message was accepted as evidence on its own.

### 1.1 Why that stance was correct — a concrete demonstration

The panel's most recent upstream commit is literally titled **`phase 12 ok`** (`89b9bbc`).
Directly underneath that claim, the audit found **16 files tracked twice in git** —
`src/pages/Admin/…` and `src/pages/admin/…`, byte-identical by blob hash — with
`src/router/index.jsx` importing some of them from each spelling. It works on a
case-sensitive filesystem and breaks on the macOS/Windows default. A phase report that
says "ok" did not detect it; an independent audit did (fixed in `3fff3b0`, with a
regression guard `src/__repoChecks__/pathCasing.test.js`).

The same pattern held on the backend: the unit suite was **not green** at baseline
(14 failing suites / 76 failing tests / 961 passing) despite phase reports describing
completed work.

---

## 2. Verification environment (what "real" meant here)

| Component | Reality | Notes |
|---|---|---|
| PostgreSQL | **17**, running | DBs `salamat_application` (live app) and `salamat_acceptance`; migrations applied by DB role `migrator` |
| Redis | **8.0.2**, running | Used by the notification worker/dispatch path |
| Backend | **running** (`node dist/src/main.js`, port 3000) | All HTTP evidence came from this live process |
| API surface | **root paths, NO `/api` prefix** | `src/main.ts` has no `setGlobalPrefix`. Only Swagger UI is mounted at `/api/docs`. `POST /auth/login`, not `/api/auth/login` |
| Outbound providers | **none configured** | No `SMTP_*`, `SMS_PROVIDER`, `KAVENEGAR_API_KEY`, `PUSH_PROVIDER`, `FCM_SERVER_KEY` in `.env`. Consequences are documented, never papered over (see §6 and the Truthfulness Audit) |
| Client bases | env-driven | panel `REACT_APP_API_URL`; app `EXPO_PUBLIC_API_BASE_URL=http://10.232.149.30:3000` (correctly **without** `/api`) |

**Method note / self-correction recorded for honesty:** an early round of probes used an
`/api/...` prefix and returned 404s. The root cause was the auditor's wrong assumption,
not a backend defect. All conclusions in this report use the corrected root-path
contract, and one earlier note ("`GET /api/communication` → 404 stub") was invalidated
and re-derived as `GET /communication` → 404.

---

## 3. Stage 0 — preflight baselines (measured, not assumed)

| Check | Backend (baseline) | Panel (baseline) | Patient App (baseline) |
|---|---|---|---|
| Unit/integration suite | **14 suites / 76 tests failing**, 961 passing | passing (50 suites, incl. 6 duplicate suites) | passing |
| Type-check | `nest build` clean | CRA build clean | `tsc --noEmit` clean |
| Lint | clean | **16 errors** (6 from duplicate trees) | 0 errors / 121 warnings |
| Production build | **`npm run start:prod` broken** (`node dist/main`, emitted path is `dist/src/main.js`) | clean | `expo export` exit=137 (recorded; no device/build claims made from it) |
| Migrations | **`migration:run` aborted on every checkout** (glob loaded a Jest spec) | n/a | n/a |
| OpenAPI | 272 paths / 334 operations; only 259 declared a security requirement | n/a | n/a |
| E2E | no browser E2E runner in-repo | smoke flows present (ops-112) | none |

Four of those baselines were **hard release blockers** (a production start command that
cannot find its entrypoint, a migration runner that cannot run, a red test suite, a
case-duplicated source tree). All were fixed during Stage 2 with regression tests — see
`RELEASE-BUG-LEDGER.md`.

---

## 4. What was independently verified as TRUE

### 4.1 Backend

* **Runtime route map ↔ OpenAPI document: 1:1.** 334 operations on both sides — zero
  undocumented routes, zero phantom routes (commit `57fb7e9`).
* **Authorization is server-side.** 88 `@UseGuards` sites, 42 `@RequirePermissions`
  sites, 100 `@Roles` sites across 76 controllers. Probed live: `GET /auth/me` → 401
  without a token; `GET /content/articles` → 401; patient → `GET /admin/users/` → 403.
* **Permission resolution is role-keyed** (`auth.role_permissions`,
  `PermissionsService.loadForUser()`), verified in the DB. This is what made the missing
  `support.*` grants a real defect (fixed `606e88c`).
* **OTP is a CSPRNG secret** — `crypto.randomInt(0, 1_000_000)` zero-padded, stored
  **bcrypt-hashed (cost 10)**, never logged, never returned in a response body.
* **Fail-closed posture** where it matters: dev-login refused (404
  `DEV_LOGIN_DISABLED`), `DB_SYNCHRONIZE` resolves to false unless explicitly enabled,
  an unconfigured CORS allowlist now rejects rather than allows everything, a failed
  bootstrap is fatal and loud instead of a silent hang.
* **Unimplemented surfaces say so:** the pharmacy medication controller throws
  `NotImplementedException` (501) for dashboard stats, analytics and stock update rather
  than returning invented numbers.

### 4.2 Panel

* 41 page components, 42 absolute route paths (+7 relative child fragments), 32 shared
  components, 163 endpoint wrappers in `src/api/endpoints.js`.
* No hard-coded backend URL (`src/api/client.js` reads `REACT_APP_API_URL`), and the
  production build **fails closed** when that origin is missing (ops-122).
* No hard-coded metrics in dashboard/analytics pages — the only literal numbers found in
  those directories are inside test fixtures.
* Idempotency keys are generated per attempt on reply/ticket/message paths (OPS-047).

### 4.3 Patient App (fresh audit)

* 86 named routes in `src/navigation/routes.ts`, 12 navigator files, 75 screen files.
* Login is **phone + OTP only** (`step: "phone" | "otp"`); there is **no** email/password
  path in the app UI even though the backend serves one (recorded as a product gap, not
  silently "fixed" — see Risk Register RR-04).
* The dev-login affordance is rendered only under `__DEV__`, and a test pins that it
  disappears when `__DEV__` is false.
* Data surfaces are honest about absence: skeletons carry no fake text, no shimmer
  theatre, no invented categories, no clipboard toast that claims a copy that did not
  happen, no "Pro active" state invented client-side.
* **One dead end found and fixed:** the forgot-password flow (see §5).

---

## 5. Material defects found by the audit (summary)

Full details, root causes, repro and regression tests: **`RELEASE-BUG-LEDGER.md`**.

| ID | Component | Sev | One-line |
|---|---|---|---|
| RV-01 (SEC-01) | backend auth | **P1** | Fixed OTP bypass code honoured + `Math.random()` OTPs + OTP/phone logged |
| RV-02 (DB-01) | backend db | **P0** | 8 entities missing from the CLI registry; `migration:generate` proposed dropping **109 constraints** |
| RV-03 (MIGCFG-001) | backend db | **P1** | `migration:run` aborted on every checkout (glob loaded a Jest spec) |
| RV-04 (BOOTCFG-001) | backend boot | **P1** | `start:prod` pointed at `dist/main`; compiler emits `dist/src/main.js` |
| RV-05 (DBCFG-002) | backend config | **P1** | `DB_SYNCHRONIZE` defaulted to **true** when unset |
| RV-06 (RV-B018) | backend authz | **P1** | `support.*` permissions granted to `admin` only → support role could never hold them |
| RV-07 (FIX-11) | backend support | **P1** | `customer-context` → HTTP 500 (`IN ()` from an empty medication list) |
| RV-08 (RV-B017 panel / FIX-7) | panel repo | **P2** | 16 files tracked twice (`Admin/` + `admin/`), router imported both spellings |
| RV-09 (CORSCFG-001) | backend security | **P2** | Empty CORS allowlist fell **open**, contradicting its own documented rule |
| RV-10 (BOOTCFG-002) | backend boot | **P2** | Failed bootstrap swallowed by a `unhandledRejection` listener → silent hang |
| RV-11 (FIX-12) | backend app-lock | **P2** | PIN failure reporting → HTTP 500 when no `user_security_settings` row existed |
| RV-12 (FIX-13) | backend notifications | **P2** | Cron re-dispatched `in_app` rows forever as "stuck deliveries" |
| RV-13 (RV-B015) | backend medication | **P2** | Refill "running low" reminders kept firing while a refill was in progress |
| RV-14 (RV-B021) | **patient app** | **P1** | Forgot-password promised a recovery email; backend has no such route → guaranteed dead end |
| RV-15 (QA-TEST-FIX-01/02) | backend tests | **P2** | Two gate assertions were false-positive / nondeterministic |
| RV-16 (contract audit) | backend docs | **P3** | 68 guarded operations declared no bearer requirement in OpenAPI |

**Every P0 and P1 above was fixed before Stage 3 began**, each with a regression test and
a re-run of the affected suite. No assertion was weakened, skipped or deleted to obtain a
green result; the red backend baseline was repaired by aligning stale specs to the real
contract and, in several places, strengthening them (commit `9094d91`).

---

## 6. What is NOT true / NOT available (stated plainly)

1. **No outbound delivery is possible in this environment.** There is no SMTP host, no SMS
   provider, no push provider configured. The platform is *truthful* about this — SMS
   returns `FAILED / PROVIDER_NOT_CONFIGURED`, push returns `FAILED / NO_ACTIVE_DEVICES`
   or `FAILED / PROVIDER_NOT_CONFIGURED`, email returns `ACCEPTED` **only** on a real SMTP
   hand-off — but the practical consequence is hard: **a patient cannot complete app login
   here**, because the app is OTP-only and OTP codes are bcrypt-hashed, so nobody can read
   the code out of the database. Owner manual QA of the patient app therefore requires
   either a real SMS provider or the env-gated dev-login in a dev build. This is written up
   as a first-class access instruction in `TEMP-QA-ACCESS.md`, not hidden.
2. **The QA seed does not cover every surface.** `refill_requests`, `connections` and
   `content_articles` were seeded empty (`optional_seed_failures: []` — not failures, just
   uncovered). The manual checklist therefore begins those flows by *creating* the data,
   which also tests the creation paths.
3. **No browser/device E2E was executed.** Panel evidence is unit + smoke flows + a real
   production build. App evidence is unit/component tests + type-check + lint; the earlier
   `expo export` exit=137 is recorded and no bundling claim is made from it.
4. **`/communication` is an empty controller** (DTO forward-declared, `GET /communication`
   → 404) while one spec text describes it as a 501 stub. Documentation nit, logged as P3.
5. **No operation in the OpenAPI document declares a 401 response** (`doc401: 0`, versus
   12 declaring 403), even though 401 is what the guards actually return. P3 documentation
   gap, logged in the Risk Register.

---

## 7. Deliverables of this stage

| Document | Contents |
|---|---|
| `RELEASE-AUDIT-REPORT.md` | this report |
| `RELEASE-PLATFORM-INVENTORY.md` | full backend/panel/app inventory: routes, guards, permissions, roles, orgs, migrations, entities, state machines, throttling, health |
| `RELEASE-ROUTE-MATRIX.md` | route/navigation matrices for both clients, with the backend calls each surface makes |
| `RELEASE-API-CONTRACT-MATRIX.md` | client ↔ backend contract audit against the live OpenAPI document |
| `RELEASE-RISK-REGISTER.md` | residual risks, deferred items, and what each one blocks |

Stage 2–4 deliverables are listed in `RELEASE-VERIFICATION-PHASE-1-4-REPORT.md`.
