# RELEASE BUG LEDGER (Stage 2)

Every defect found by the independent verification, with **repro → root cause → fix →
regression test → verification**, per the engagement's bug policy. No assertion was
weakened, skipped or deleted to obtain a green result; where a *test* was the defect, the
test was corrected to the real contract and usually made stricter.

Canonical IDs are `RV-nn`. Where a commit message used a different local label
(`SEC-01`, `DB-01`, `FIX-11`, `MIGCFG-001`, `RV-B0xx`, …) both are shown. **Bookkeeping
note recorded honestly:** the upstream commit messages reuse `RV-B015`/`RV-B017`/`RV-B018`
for more than one defect; the canonical column below is the authority.

Status legend: **FIXED** (code changed + regression test + re-verified) · **OPEN** (logged,
not fixed, with reason) · **ACCEPTED** (verified intended behaviour, risk documented).

---

## A. Fixed — backend (`salamat_backend`, HEAD `16abdad`)

### RV-01 · SEC-01 · **P1 · FIXED** `f4481f6`
* **Component:** `modules/auth` — `requestOtp()`, OTP generation, logging.
* **Repro:** call `POST /auth/phone/request-otp`, then answer the challenge with the fixed
  code `123456`; read the application log stream.
* **Observed:** the bypass code authenticated; OTPs were produced with `Math.random()`;
  the OTP **and the phone number** were written to the log.
* **Root cause:** a development convenience was never gated, a non-CSPRNG was used for a
  secret, and the code was logged for debugging.
* **Fix:** the bypass is rejected unless explicitly enabled in a **non-production**
  environment (production refuses outright); codes come from `crypto.randomInt(0, 1_000_000)`
  zero-padded; neither OTP nor full MSISDN reaches the logs.
* **Regression:** `auth-otp-security.spec.ts` (**9 tests**) pinning the production refusal.
* **Verified live:** security matrix `AUTH` — the fixed dev OTP is refused when no challenge
  was issued **and** when a genuine challenge exists; functional matrix `OTP-02/03` — no
  6-digit code in any response, and no delivery claim without a provider.

### RV-02 · DB-01 · **P0 · FIXED** `d1d97b6`
* **Component:** `src/data-source.ts` (TypeORM CLI entity registry) + entity index declarations.
* **Repro:** `npm run migration:generate -- -n Probe` against a database migrated to HEAD.
* **Observed:** the generated migration proposed **dropping 109 constraints**.
* **Root cause:** **8 entities** were missing from the CLI registry, and several integrity
  unique indexes existed only as raw SQL inside migrations, so the ORM considered them
  surplus. Applying the generated migration would have destroyed data integrity.
* **Fix:** register the 8 missing entities; declare the unique indexes on the entities
  (`chat-conversation`, `chat-message`, `notification`, `pharmacy`, …).
* **Regression:** `data-source.registry.spec.ts` (**12 tests**) which builds the DataSource
  and asserts registry completeness.
* **Verified:** `migration:generate` against a fresh empty database now reports **0** drops.

### RV-03 · MIGCFG-001 / RV-B020 · **P1 · FIXED** `64fdbba`
* **Component:** migration runner configuration (glob).
* **Repro:** `npm run migration:run` on any clean checkout.
* **Observed:** aborted before applying anything —
  `ReferenceError: describe is not defined at src/migrations/support-role-permissions.db.spec.ts:52`.
* **Root cause:** the migration glob also matched `*.db.spec.ts`, so Jest specs were loaded
  as migrations.
* **Fix:** enumerate the directory and exclude `*.spec.*` / `*.test.*`.
* **Regression:** `src/data-source.migrations.spec.ts` (**8 tests**) with a **negative
  control** — restoring the glob fails 2 of them.
* **Verified:** migrations apply; full suite at the time 158/158 suites, 1186/1186 tests.

### RV-04 · BOOTCFG-001 · **P1 · FIXED** `95333dc`
* **Component:** `package.json` `start:prod`.
* **Repro:** `npm run build && npm run start:prod`.
* **Observed:** `Error: Cannot find module '/…/dist/main'`.
* **Root cause:** `nest build` emits `dist/src/main.js` (tsconfig.build excludes only
  `node_modules`/`test`/`dist` and `**/*spec.ts`, so `scripts/*.ts` and `sdk/typescript/*.ts`
  are compiled too and the common root becomes the repo root), while the script pointed at
  `dist/main`. **The production start command could not start production.**
* **Fix:** point `start:prod` at the emitted entry.
* **Regression:** `src/start-prod-entry.spec.ts` (**5 tests**) + negative control.
* **Verified:** `npm run start:prod` boots ("Nest application successfully started"); the
  live instance used for all HTTP evidence in this engagement is that build.

### RV-05 · DBCFG-002 / RV-B016 · **P1 · FIXED** `9d9a83b`
* **Component:** `app.module.ts` — `DB_SYNCHRONIZE` resolution.
* **Repro:** boot with `DB_SYNCHRONIZE` **absent** from the environment.
* **Observed:** synchronization resolved to **true** (`(config.get('DB_SYNCHRONIZE') ?? 'true') === 'true'`).
* **Root cause:** a default of `'true'` in the nullish branch — a production deploy missing
  one variable let the ORM diff the entity model against the live schema at startup and
  ALTER it, dropping columns, constraints and indexes it considered surplus. Silent,
  unversioned schema change.
* **Fix:** fail-closed resolution; never enabled in production.
* **Regression:** `db-synchronize.policy.spec.ts` (**12 tests**) including the production refusals.

### RV-06 · RV-B018 · **P1 · FIXED** `606e88c`
* **Component:** authorization seed — migration `1792000000001`.
* **Repro:** sign in as a `support` user and open the staff ticket inbox.
* **Observed:** the support principal could never hold any `support.*` permission.
* **Root cause:** the migration seeded the eleven `support.*` codes to the **`admin`** role
  only, "as the reference grant", deferring support staff to "real operational grants" —
  but `auth.role_permissions` is keyed **by role** and `PermissionsService.loadForUser()`
  resolves from the user's role alone, so no such mechanism exists.
* **Fix:** grant the `support.*` vocabulary to the `support` role.
* **Regression:** a **DB-gated** spec (`RUN_DB_TESTS=1`) asserting the grants against a real database.
* **Verified live:** `RBAC`/`ORG` rows — support sees the own-org inbox (`SUP-DUAL-04`,
  non-empty) and is refused everywhere else.

### RV-07 · FIX-11 · **P1 · FIXED** `c23cc11`
* **Component:** `SupportCustomerContextService.getCustomerContext()`.
* **Repro:** `GET /support/tickets/{id}/customer-context?access_reason=ticket_id` for a
  customer who has a patient profile but **no active medication**.
* **Observed:** HTTP **500** `INTERNAL_ERROR` — `QueryFailedError: syntax error at or near ")"`.
* **Root cause:** the adherence aggregate expanded `a.patient_medication_id IN (:...ids)`
  from an **empty** array, producing the invalid SQL predicate `IN ()`.
* **Fix:** skip/short-circuit the aggregate when the medication list is empty.
* **Regression:** added to the existing OPS-045 spec — one case asserts the aggregate is
  never built from an empty list. Suite 10/10; full suite at the time 153/153, 1138/1138.
* **Verified live:** `SUP-CTX-03` → **200** for the seeded own-org ticket.

### RV-09 · CORSCFG-001 / RV-B017 · **P2 · FIXED** `dfe2078`
* **Component:** `main.ts` CORS callback.
* **Repro:** boot with `CORS_ORIGINS` unset (the banner prints `CORS_ORIGINS=(empty - reject all)`).
* **Observed:** the installed callback did the opposite —
  `if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) { … allow … }`,
  i.e. an unconfigured deployment accepted **every** browser origin.
* **Root cause:** the fail-closed rule was documented and printed but not implemented.
* **Fix:** an empty allowlist rejects; `*` is no longer treated as "allow all" by accident.
* **Regression:** `src/config/cors-origin.policy.spec.ts` (**18 tests**) + negative control.

### RV-10 · BOOTCFG-002 / RV-B019 · **P2 · FIXED** `f2175bc`
* **Component:** `main.ts` bootstrap.
* **Repro:** `NODE_ENV=production CORS_ORIGINS=* npm run start:prod` (the boot guard throws).
* **Observed:** the process **hung silently** instead of exiting — a failed deploy looks like
  a slow one.
* **Root cause:** a bare `bootstrap();` plus `winston` registering a
  `process.on('unhandledRejection')` listener, which disables Node's default terminate-on-
  unhandled-rejection behaviour; every throw inside bootstrap was swallowed.
* **Fix:** await bootstrap and exit non-zero with the reason logged.
* **Regression:** `src/bootstrap-failure.spec.ts` (**5 tests**, source-level — the runtime
  behaviour is asserted by the guard's own tests).

### RV-11 · FIX-12 · **P2 · FIXED** `e257514`
* **Component:** `AppLockService.reportFailure` (`POST /account/app-lock/failure`).
* **Repro:** report a wrong PIN for an account with **no** `auth.user_security_settings` row.
* **Observed:** HTTP **500** — `invalid input syntax for type integer: "NaN"`.
* **Root cause:** the insert path derived a numeric field from a missing row, yielding `NaN`.
  Security impact: the lockout silently did not exist for exactly the accounts that had
  never configured one.
* **Fix:** record failures for accounts with no stored lock row.
* **Regression:** **5 tests** with a mock reproducing **both** halves of the failure.
* **Verified live:** `LOCK-000..005` — lock on the 5th wrong PIN, escalating cooldown,
  survives a new session, clears only on a verified unlock.

### RV-12 · FIX-13 · **P2 · FIXED** `180e9b4`
* **Component:** `NotificationCronService` / `NotificationWorker`.
* **Repro:** run the instance for ≥5 minutes with `in_app | pending` rows.
* **Observed:** an endless loop every five minutes — `Re-dispatched 5 stuck notification(s)`
  immediately followed by `dispatch failed: IN_APP notifications do not require provider
  dispatch`.
* **Root cause:** the stuck-delivery sweep treated `in_app` rows (which are terminal and need
  no provider) as provider deliveries.
* **Fix:** exclude `in_app` from the sweep.
* **Verified:** full suite at the time 154/154 suites, 1150/1150 tests; no recurrence in the
  live instance during the verification window.

### RV-13 · RV-B015 · **P2 · FIXED** `5a29627`
* **Component:** `MedicationRefillIntelligenceService.evaluateInventory()`.
* **Repro:** open a refill request for a patient, then wait for the six-hourly
  `MedicationRefillScheduler`.
* **Observed:** the patient kept receiving "you are running low" reminders **while a refill
  was already in progress**.
* **Root cause:** two call paths — the per-intake path via `MedicationDepletionService`
  skipped evaluation when `refill_in_progress` was set, the cron path via `evaluateAll()`
  did not.
* **Fix:** honour `refill_in_progress` on both paths.
* **Regression:** `medicationRefillIntelligence.service.spec.ts` (**9 tests**).

### RV-15 · QA-TEST-FIX-01/02 · **P2 · FIXED** `c537e24`
* **Component:** release gate assertions (e2e).
* **Defect 1:** the content-platform credential check used a naive substring match on
  `password`, which also matched the legitimate `must_change_password` field and reported a
  **credential leak that does not exist** (false positive).
* **Defect 2:** the migration-baseline gate ordered migrations by timestamp `DESC LIMIT 1`,
  but **two migrations share timestamp `1793000000000`** → nondeterministic pass/fail.
* **Fix:** target actual secret exposure; order deterministically.
* **Note:** both were *tests* that lied. Correcting them is required by the no-fake-green
  policy in both directions — a test that fails for the wrong reason is as unusable as one
  that passes for the wrong reason.

### RV-16 · contract audit · **P3 · FIXED** `57fb7e9`
* **Component:** OpenAPI generation (`@ApiBearerAuth` coverage).
* **Observed:** runtime route map ↔ document matched 1:1 (334 operations both sides), but
  only **259** declared a security requirement, and **68 of the remaining 75** are guarded
  at runtime by `JwtAccessGuard`.
* **Impact:** generated clients/SDKs and any developer reading `/api/docs` saw routes as
  unauthenticated that are not.
* **Fix:** declare the bearer requirement on every guarded controller → **327/334** now
  declare security (the 7 that do not are the public auth endpoints).

### RV-17 · **P2 · FIXED** `9094d91`
* **Component:** backend unit suite.
* **Observed at baseline:** **14 failing suites / 76 failing tests / 961 passing.**
* **Root cause:** every failure was a spec that had **drifted** from the code it claims to
  test — not 76 product defects.
* **Fix:** align the stale specs to the real contract; several assertions were
  **strengthened** in the process. None was weakened, skipped or deleted.
* **Verified:** 150 suites / 1115 passing / 0 failing at the time; **today 156 suites
  passed + 2 DB-gated skipped, 1177 passed + 9 skipped = 1186 total, 0 failing.**

## B. Fixed — panel (`salamat_panel`, HEAD `3fff3b0`)

### RV-08 · RV-B017 / FIX-7 · **P2 · FIXED** `3fff3b0`
* **Component:** repository source tree + `src/router/index.jsx`.
* **Repro:** `git ls-files | sort -f | uniq -di` (case-insensitive duplicate check), or
  clone on macOS/Windows.
* **Observed:** **16 files tracked twice** — `src/pages/Admin/…` and `src/pages/admin/…`,
  byte-identical (verified by blob hash and `diff -rq`) — with the router importing some of
  them from **each** spelling.
* **Root cause:** a case-only rename was committed as an addition. Works on a
  case-sensitive filesystem; broken on a case-insensitive one (the macOS/Windows default),
  where both spellings denote one directory: git reports phantom modifications, a fresh
  checkout can leave files missing or stale, and which copy a build resolves depends on
  checkout order.
* **Fix:** removed the duplicate lowercase tree (16 files), repointed **9** router imports at
  the canonical `src/pages/Admin`; the 12 files that only ever existed under `Admin/` are
  untouched (28 files in one directory).
* **Regression:** `src/__repoChecks__/pathCasing.test.js` (**4 tests**) — no two tracked
  paths differ only by case (read from the git index, with a filesystem fallback so the
  guard never passes vacuously), exactly one admin pages directory, no import from the
  removed path, every `pages/Admin` import resolves.
* **Verified:** 45 suites / 296 tests pass and the production build succeeds. Suite count
  fell from 50 because six removed files were duplicate suites; all six canonical copies run.
  ESLint errors fell 16 → 10 for the same reason.

## C. Fixed — patient app (`salamat_patientApp`, HEAD `d9e3f69`)

### RV-14 · RV-B021 · **P1 · FIXED** `d9e3f69`
* **Component:** `ForgotPasswordScreen` + `authApi.forgotPassword` + `useForgotPassword`.
* **Repro:** open *Login → «ورود بدون رمز عبور»* (formerly «بازیابی رمز عبور»), enter any
  email, tap send — against the real backend.
* **Observed:** «خطای غیرمنتظره. لطفاً دوباره تلاش کنید.» every time. The backend serves no
  such route:
  `POST /auth/forgot-password → 404 {"code":"NOT_FOUND","message":"Cannot POST /auth/forgot-password"}`,
  absent from the live OpenAPI document, and there is **no** password-reset token, reset
  route or recovery-link email anywhere in the backend.
* **Root cause:** the client was written against an imagined contract. The unit tests
  **masked** it by mocking `authApi.forgotPassword` to *resolve* and asserting the
  «لینک بازیابی ارسال شد» success view — a test pinning a contract that cannot hold.
  Combined with an OTP-only login screen and invitation-gated registration, a user who lost
  their password had **no way forward**.
* **Fix (smallest safe change, no scope expansion):** the screen now states plainly that
  email recovery is unavailable in this version, explains the real mechanism (a one-time
  code to the registered mobile number), and routes to `Auth.Login`. The dead call chain was
  removed (`forgotPassword`, `ForgotPasswordRequest`, `useForgotPassword`); the route and
  entry point are kept, so navigation is unchanged. The login footer label changed from
  «بازیابی رمز عبور» to «ورود بدون رمز عبور» so it no longer advertises something the
  platform cannot do. **No backend feature was invented to satisfy the client.**
* **Regression:** `ForgotPasswordScreen.test.tsx` rewritten (**5 tests**) — capability named
  unavailable, no «لینک بازیابی ارسال شد» copy anywhere, no email input, navigation to
  `Auth.Login`, and **no auth endpoint called at all**; the screen is rendered *without* a
  `QueryClientProvider`, so re-introducing a mutation would throw. The `LoginScreen`
  recovery test keeps its navigation assertion against the new label.
* **Verified:** jest **884/884** (88 suites, three consecutive clean runs), `tsc --noEmit`
  clean, ESLint **0 errors** on every touched file (a pre-existing dead `LoginRequest`
  import was removed there too). Contract audit re-run: **0 unserved calls**.

## D. QA-harness defects (found and fixed — recorded because they produced false signals)

| ID | Harness defect | Symptom | Fix |
|---|---|---|---|
| RV-H1 | The security matrix reused tokens the seeder had written earlier; access tokens live **15 minutes** | after a rebuild, **23 checks failed at once** — including `admin token → GET /auth/me`, which reads exactly like a catastrophic authentication regression but was not one | re-authenticate every run (`9f01ffd`) |
| RV-H2 | Duplicate check id in the matrix | two different checks reported under one id, so the summary could not be trusted | id fixed, bypass-door checks added (`df45369`) |
| RV-H3 | Functional matrix called `expectStatus(id, name, expected, res)` while `lib.mjs` declares `(id, name, res, expected, …)` | **74 bogus FAILs**, every row reporting `actual=undefined` | one local wrapper fixes the order, with a comment saying why (`16abdad`) |
| RV-H4 | Three wrong expectations: 403 expected on a **dual-audience** list for a permissionless staff principal, on a **self-scoped** `/my` route for a second patient, and on the **platform-admin** cross-org read | 3 FAILs that were not defects | each replaced with a **stricter** assertion (7 + 2 + 4 checks) — see `RELEASE-QA-MATRIX.md` §4 |
| RV-H5 | An isolation probe expected 403 when a patient read **their own** ticket | 1 FAIL in the Stage-4 account verification | DB query proved `opened_by` = that patient; expectation corrected, and the stronger property asserted instead |

## E. Open / accepted items (not fixed, with reasons)

| ID | Item | Sev | Status | Why not fixed |
|---|---|---|---|---|
| RR-01 | No SMS/SMTP/push provider configured → OTP is generated but not delivered, and cannot be read (bcrypt-hashed). **Patient-app login cannot be completed in this environment** | **P1** (config) | OPEN | requires owner credentials; fabricating a provider or faking delivery is forbidden. Workarounds documented in `TEMP-QA-ACCESS.md` |
| RR-02 | Seed gaps: `refill_requests`, `connections`, `content_articles` are empty | P2 | OPEN (by design) | left to the manual checklist so the **creation** flows are themselves tested |
| RR-03 | No browser/device E2E executed | P2 | OPEN | no browser/device automation available in this sandbox |
| RR-04 | Patient app offers **no password login** although the backend accepts `email+password` for patients | P2 (product) | OPEN | product scope decision; not the auditor's to make |
| RR-05 | Panel's committed OpenAPI snapshot has **273** paths vs **272** live; the extra one is the phantom `/communication`. The panel's contract gate reads the snapshot, so it cannot detect this drift | P3 | OPEN | regenerating the snapshot is a release-engineering action; no panel call depends on the phantom path |
| RR-06 | `/communication` ships a forward-declared DTO and an **empty controller** (→ 404) while one spec text calls it a 501 stub | P3 | OPEN | implement or remove — product scope |
| RR-07 | **0** of 334 operations document a `401` response (403 is documented on 12) | P3 | OPEN | documentation work across every guarded controller; no runtime impact |
| RR-08 | A dev-login session is not distinguishable in audit records (it delegates to the normal login path) | P3 | ACCEPTED | the door is dual-gated, refused with 404 today, and pinned by tests |
| RR-09 | `Math.random()` used for **non-secret** idempotency/temp ids (panel ×3, app ×4). All real secrets use CSPRNG | P3 | ACCEPTED | no observed defect; changing four working flows for hygiene alone was out of scope |
| RR-10 | One **non-reproducible** app test flake: a single run reported 1 failed / 883 passed; the three following runs were 884/884 | P3 | OPEN (unreproduced) | the failing test name was not captured in that run |
| RR-11 | `expo export` exited **137** (OOM/kill) in this sandbox → release bundling unverified | P2 | OPEN | environment limit; no bundling claim is made |
| RR-12 | **9 backend tests in 2 suites are skipped** (DB-gated, need `RUN_DB_TESTS=1`) | P3 | OPEN | transparency; the DB-gated specs were executed when their fixes landed |
| RR-13 | App lint baseline: **120 warnings, 0 errors** | P3 | OPEN | warnings are pre-existing style/dead-code items; no error is outstanding |
| RR-14 | Platform-admin carries **no org scope** by design — one compromised admin crosses every organization | P2 | ACCEPTED | verified intended; compensate with few admin accounts + audit review |
| RR-15 | The GitHub token shared in the first message of this engagement is **compromised** | **P1** (hygiene) | ACTION REQUIRED | revoke it. It was never written into any git config, credential store or file here |
| RR-16 | Combined effect of RR-01 + RR-04: a patient who loses their phone number has **no self-service recovery path** in this release | P2 | OPEN | product decision (password login in-app, or a real reset flow with a real email provider) |

## F. Severity roll-up

| Severity | Found | Fixed | Open / accepted | Which |
|---|---|---|---|---|
| **P0** | 1 | **1** | 0 | fixed: RV-02 |
| **P1** | 9 | **7** | 2 | fixed: RV-01, RV-03, RV-04, RV-05, RV-06, RV-07, RV-14 · open: RR-01 (environment config), RR-15 (credential hygiene — owner action) |
| **P2** | 14 | **8** | 6 | fixed: RV-08, RV-09, RV-10, RV-11, RV-12, RV-13, RV-15, RV-17 · open/accepted: RR-02, RR-03, RR-04, RR-11, RR-14, RR-16 |
| **P3** | 9 | **1** | 8 | fixed: RV-16 · open/accepted: RR-05, RR-06, RR-07, RR-08, RR-09, RR-10, RR-12, RR-13 |
| **Totals** | **33** | **17** | **16** | plus **5 QA-harness defects** (RV-H1…RV-H5), all fixed — they carry no product severity but they produced false signals, so they are logged |

**Every P0 and every P1 code defect was fixed before Stage 3 began**, each with a
regression test and a re-run of the affected suite. The two remaining P1 items are not code
defects: they are an environment configuration gap (no outbound provider) and a credential
hygiene action (revoke the exposed token) that only the owner can complete.
