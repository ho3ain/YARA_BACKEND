# RELEASE RISK REGISTER (Stage 1 → carried through Stage 4)

Residual risks at the end of the independent verification. Each entry states what was
**observed**, what it **blocks**, and what the owner must do. Nothing here is speculative:
every row cites a command result, an HTTP observation, a DB query or a source line at the
recorded HEADs (backend `f2175bc`, panel `3fff3b0`, app `d9e3f69`).

Severity: **P0** release blocker · **P1** must fix before owner QA · **P2** fix soon /
constrains QA · **P3** hygiene.

| ID | Risk | Sev | Status | Evidence |
|---|---|---|---|---|
| **RR-01** | **No outbound provider is configured** (no `SMTP_HOST`, `SMS_PROVIDER`, `KAVENEGAR_API_KEY`, `PUSH_PROVIDER`, `FCM_SERVER_KEY`). OTP codes are generated, bcrypt-hashed and **not delivered**; nobody can read them out of the DB. The patient app is OTP-only, so **app login cannot be completed in this environment** | **P1** (environment/config) | OPEN — environmental, not a code defect | `.env` key inspection (names only); `POST /auth/phone/request-otp` → 200 with an explicit "no SMS provider … NOT delivered by SMS" message; `bcrypt.hash(code, 10)` in `auth.service.ts`; `LoginScreen` steps are `phone → otp` only |
| **RR-02** | **QA seed does not cover three surfaces**: `refill_requests = 0`, `connections = 0`, `content_articles = 0` (`optional_seed_failures: []` — uncovered, not failed). Pharmacy refill queue, care-network connections and content surfaces start empty | P2 | OPEN — mitigated by the checklist | `qa/out/qa-manifest.json`; DB counts |
| **RR-03** | **No browser/device E2E was executed.** Panel evidence = 45 suites / 296 tests + smoke flows + a real production build. App evidence = 88 suites / 884 tests + `tsc` + lint. No clicks, no gestures, no real device | P2 | OPEN — this is exactly what owner manual QA covers | test runs recorded in `RELEASE-AUTOMATED-QA-REPORT.md` |
| **RR-04** | **Patient app offers no password login** although the backend accepts `email + password` for patients (all 10 QA accounts, including patients, authenticated that way). A patient who knows their password cannot use it in the app; recovery depends entirely on OTP delivery | P2 (product) | OPEN — deliberately **not** "fixed" (would expand product scope) | `LoginScreen.tsx` (OTP-only); `POST /auth/login` 200 for `qa.patient.a1` |
| **RR-05** | **Panel contract snapshot drift**: committed `openapi/openapi-v1.yaml` has 273 paths, the live API 272. The extra path `/communication` is a phantom (empty controller → 404). The panel's contract gate validates against the snapshot, so it cannot detect this class of drift | P3 | OPEN — no live impact today | snapshot vs live diff; `GET /communication` → 404 |
| **RR-06** | **Dead surface**: the communication module ships a forward-declared DTO and an empty controller, and one spec text calls it a 501 stub while it is a 404 | P3 | OPEN | `create-communication.dto.ts`; live probe |
| **RR-07** | **`401` is documented on 0 of 334 operations** (403 on 12) although guards return 401 for missing/invalid tokens. Generated clients and SDK readers under-model the most common auth failure | P3 | OPEN | live OpenAPI summary |
| **RR-08** | **A development bypass door exists** (`POST /auth/dev-login`, app dev-login button). It is dual-gated (`NODE_ENV != production` **and** `AUTH_DEV_BYPASS=true`) and currently refused with 404 `DEV_LOGIN_DISABLED`; the flag is unset here. Residual risk: a leaked `AUTH_DEV_BYPASS=true` in a *non*-production-but-internet-reachable environment. A dev-login session is **not** distinguishable in audit records (it delegates to the normal login path) | P3 | MITIGATED + pinned by tests | `auth.controller.ts:43-47`; security matrix `AUTH-920`; `df45369` |
| **RR-09** | **`Math.random()` is used for non-secret identifiers**: panel idempotency keys (3 sites: `api/client.js`, `DoctorMessagesPage`, `DoctorThreadPage`, `TicketDetailPage`) and app temp ids (`medicationPlanMapper`, `ReminderReviewScreen`, plus an explicit `crypto.getRandomValues` fallback in `endpoints/support.ts`). These are uniqueness tokens, not secrets; **all actual secrets use CSPRNG** (`crypto.randomInt` for OTPs) | P3 | ACCEPTED — documented | Stage 3 sweep, `RELEASE-TRUTHFULNESS-AUDIT.md` |
| **RR-10** | **One non-reproducible test flake** in the app suite: a single run reported 1 failed / 883 passed; the three subsequent runs were 884/884. The failing test name was not captured in that run | P3 | OPEN (unreproduced) | run logs `/tmp/app_jest*.log` |
| **RR-11** | **Release bundling of the app is unverified**: `expo export` exited **137** (OOM/kill) in this sandbox. No claim is made that a production bundle builds | P2 | OPEN | recorded in the app repo history and here |
| **RR-12** | **9 backend tests in 2 suites are skipped** (DB-gated) and did not execute in this environment | P3 | OPEN — transparency | `Test Suites: 2 skipped, 156 passed` |
| **RR-13** | **App lint baseline: 120 warnings, 0 errors** (one dead import removed during RV-14 took it from 121) | P3 | OPEN | eslint run |
| **RR-14** | **Platform-admin carries no organization scope by design** — an `admin` can read any org's roster. Verified as intended, but it concentrates privilege: a single compromised admin account crosses every organization | P2 (accepted design) | ACCEPTED — must be compensated by few admin accounts + audit review | security matrix `ORG` block |
| **RR-15** | **The GitHub token shared in the first message of this engagement must be treated as compromised** and revoked. It was never written into any git config, credential store or file in this workspace | **P1** (hygiene, external to the code) | ACTION REQUIRED BY OWNER | advised at the time of exposure |
| **RR-16** | **Password-recovery UX gap**: with RR-01 and RR-04 combined, a patient who loses their phone number has **no** self-service recovery path in this release | P2 | OPEN — product decision required | consequence of RV-14 analysis |

---

## Deferred items (explicitly NOT fixed, with reasons)

| Item | Why it was not fixed here |
|---|---|
| Implementing a backend password-reset flow (token + email) | Would **expand product scope** and requires a real email provider; the instruction forbids inventing features and faking delivery. The client was made truthful instead (RV-14) |
| Adding email/password login to the patient app | Product scope decision (RR-04) |
| Implementing `/communication` | Product scope; the surface is honestly absent today (RR-06) |
| Configuring SMS/SMTP/FCM credentials | Requires owner secrets; cannot be fabricated (RR-01) |
| Replacing `Math.random()` idempotency keys with UUIDs | No observed defect; would touch four working flows for hygiene alone (RR-09) |
| Seeding refills/connections/articles in the QA harness | Left to the manual checklist on purpose so that the **creation** flows are themselves tested (RR-02) |

## Closed risks (fixed during this engagement)

Fixed with root cause, regression test and re-verification — full detail in
`RELEASE-BUG-LEDGER.md`:

| Closed | Fix commit |
|---|---|
| OTP bypass code honoured in production + `Math.random()` OTPs + OTP/phone logged (P1) | `f4481f6` |
| `migration:generate` proposed dropping **109** integrity constraints (P0) | `d1d97b6` |
| `migration:run` aborted on every checkout (P1) | `64fdbba` |
| `start:prod` pointed at a path the compiler never emits (P1) | `95333dc` |
| `DB_SYNCHRONIZE` defaulted to **true** when unset (P1) | `9d9a83b` |
| `support.*` permissions unreachable by the support role (P1) | `606e88c` |
| `customer-context` HTTP 500 on an empty medication list (P1) | `c23cc11` |
| 16 panel files tracked twice (`Admin/` + `admin/`) (P2) | `3fff3b0` |
| Empty CORS allowlist failed **open** (P2) | `dfe2078` |
| Failed bootstrap swallowed → silent hang (P2) | `f2175bc` |
| PIN-failure reporting HTTP 500 with no settings row (P2) | `e257514` |
| `in_app` notifications swept forever as "stuck" (P2) | `180e9b4` |
| Refill reminders fired while a refill was in progress (P2) | `5a29627` |
| Patient app forgot-password dead end (P1) | `d9e3f69` |
| Two false-positive/nondeterministic gate assertions (P2) | `c537e24` |
| Red backend suite: 76 failing tests → 0, without weakening a single assertion | `9094d91` |
| 68 guarded operations undeclared in OpenAPI (P3) | `57fb7e9` |
