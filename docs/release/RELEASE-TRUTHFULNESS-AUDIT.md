# RELEASE TRUTHFULNESS AUDIT (Stage 3)

Zero-fake audit of all three repositories: does anything in **production** code pretend to
do work it does not do, report success it did not achieve, or render data that does not
exist?

Method: a static sweep of production sources (tests excluded) across all three repos, then
**classification of every hit**, then live verification of the claims that matter
(providers, metrics, created records). Findings are cross-referenced to
`RELEASE-BUG-LEDGER.md` and `RELEASE-RISK-REGISTER.md`.

---

## 1. Sweep results

Pattern set: `Math.random`, `DEV_MODE`, `dev_login`/`devLogin`, `BYPASS`, `SKIP_AUTH`,
`DISABLE_AUTH`, `fake/Fake/FAKE`, `dummy`, `simulat*`, `not implemented`,
`NOT_IMPLEMENTED`, `lorem`, `placeholder data`, `hardcoded/hard-coded`, `TODO: implement`,
`sample data`, `demo data`. Scope: `src/` of each repo, `--include` limited to source
extensions, excluding `node_modules`, `dist`, `build`, `coverage`, `.git`, `.expo`, and all
`*.test.*` / `*.spec.*` / `__mocks__` files.

| Repo | Total hits | **Production-code hits** | Classified as a production fake |
|---|---|---|---|
| `salamat_backend` | 91 | **42** | **0** |
| `salamat_panel` | 32 | **18** | **0** |
| `salamat_patientApp` | 62 | **40** | **0** |
| **Total** | 185 | **100** | **0** |

Raw hits are preserved at `/tmp/ev/stage3/{repo}.prod.txt` (and `.all.txt` including tests).

## 2. Classification of all 100 production hits

| Class | Count | Verdict | Examples |
|---|---|---|---|
| **A. Comments documenting the ABSENCE of a fake** | ~76 | Honest — these are the codebase's own honesty annotations | `notification.entity.ts`: "support lifecycle notifications (in_app only; **no fake providers**)"; `pushProvider.service.ts`: "a previous implementation simulated a successful dispatch … and reported ACCEPTED — **fake provider success**"; `panel/app/queryClient.js`: "the panel reflects reality, it does not simulate it"; `Topbar.jsx`: "the REAL unread-notification badge … **No fake counts**"; `app/lib/api/endpoints/auth.ts`: "No Mock. No Fake. Real Backend only." |
| **B. Env-gated development doors** | 10 (`devLogin`/`BYPASS`) | Honest **and closed** — see §3 | backend `auth.controller.ts:43-47`, `auth.service.ts`; app `useDevLogin.ts`, `LoginScreen.tsx` (`__DEV__` only) |
| **C. `Math.random()` for NON-SECRET identifiers** | 9 | Accepted, documented (RR-09) — every real secret uses a CSPRNG | panel `api/client.js:183` (`req-<ts>-<rand>` request key), `DoctorMessagesPage`, `DoctorThreadPage`, `TicketDetailPage` (idempotency keys); app `medicationPlanMapper` (temp id), `ReminderReviewScreen` (temp id), `endpoints/support.ts:159` (explicit fallback **only** when `crypto.getRandomValues` is unavailable) |
| **D. `NOT_IMPLEMENTED` used truthfully** | 12 | Honest — the platform says "not implemented" instead of faking | backend `pharmacyMedication.controller.ts`: dashboard stats, analytics and stock update each `throw new NotImplementedException(...)` → **501** with an explicit message; `all-exceptions.filter.ts` maps 501 → the stable code `NOT_IMPLEMENTED`; app `authErrors.ts` translates it to «این قابلیت هنوز فعال نشده است.» |
| **E. "hardcoded" appearing in a comment that REJECTS hardcoding** | 3 | Honest | app `support.config.ts`: a hardcoded 115/911 in a shipped binary is rejected because the operator's licensed jurisdiction decides it; `reminder/forms/utils/timeAdapter.ts` documents removing a hardcoded `08:00` for every row; `backend/message-catalog.ts`: "stable keys, never hard-coded copy" |

**No hit in any repository is a production fake.** The two classes that could have been
(B and C) were verified individually below.

## 3. Development bypass doors — verified CLOSED

| Door | Gate | Observed live |
|---|---|---|
| `POST /auth/dev-login` | `NODE_ENV === 'production' \|\| AUTH_DEV_BYPASS !== 'true'` → `throw NotFoundException('DEV_LOGIN_DISABLED: …')` | **404 `DEV_LOGIN_DISABLED`**, no `access_token` in the body. `AUTH_DEV_BYPASS` is **absent** from `.env` |
| The fixed dev OTP `123456` | rejected unless explicitly enabled in a non-production env; production refuses outright | refused **both** when no challenge was issued **and** against a genuine challenge (security matrix `AUTH-921/922`) |
| App dev-login button | rendered only under `__DEV__` | a test pins its absence when `__DEV__` is false (`LoginScreen.test.tsx`) |
| QA harness (seeder + both matrices) | `assertNotProduction(stage)` in `qa/lib.mjs` — refuses when `NODE_ENV` is `production`/`prod` | source-verified; the harness also never writes credentials into git (`qa/out/` gitignored, `qa-credentials.json` mode `0600`) |
| TypeORM `DB_SYNCHRONIZE` | resolves fail-closed; never in production | 12 policy tests (RV-05) |
| CORS with an empty allowlist | rejects all origins | 18 policy tests (RV-09) |

**Residual (accepted) risk:** a leaked `AUTH_DEV_BYPASS=true` in a non-production but
internet-reachable environment would open the door, and a dev-login session is not
distinguishable in audit records (it delegates to the normal login path). Logged as
**RR-08 (P3)**.

## 4. Provider truthfulness — the highest-risk area, verified three ways

The rule applied: **an outbound provider must never report SUCCESS without a real provider
having accepted the message.**

| Provider | Behaviour in source | Observed live |
|---|---|---|
| **SMS** (`smsProvider.service.ts`) | No provider is wired. Returns `FAILED` + `PROVIDER_NOT_CONFIGURED`. The file records that "the previous stub returned ACCEPTED with a fabricated `sms-<timestamp>` id — fake provider success" | `POST /auth/phone/request-otp` for a real QA phone → **HTTP 200** with a message stating an OTP was generated, that **no SMS provider is configured**, and that the code was **NOT delivered by SMS**. Functional matrix `OTP-03` asserts the response does not claim delivery |
| **Email** (`emailProvider.service.ts`) | `ACCEPTED` **only** when the transport hands the message to a configured SMTP server; `FAILED` + `PROVIDER_NOT_CONFIGURED` when mail is unconfigured (logging transport / missing `SMTP_HOST`); `FAILED` + `RECIPIENT_UNAVAILABLE` when there is no recipient. **`ACCEPTED` is never promoted to `DELIVERED`** | No `SMTP_*` variable is set in this environment, so no `ACCEPTED` can be produced here — which is the honest outcome |
| **Push** (`pushProvider.service.ts`) | No active devices → `FAILED` + `NO_ACTIVE_DEVICES`; devices but no provider → `FAILED` + `PROVIDER_NOT_CONFIGURED`. The file records that a previous implementation "simulated a successful dispatch (log lines + a fabricated `push-<timestamp>` message id) and reported ACCEPTED" | No `PUSH_PROVIDER` / `FCM_SERVER_KEY` set; `in_app` rows are terminal and are no longer swept as "stuck deliveries" (RV-12) |
| **OTP secret handling** | `crypto.randomInt` (CSPRNG), bcrypt-hashed at cost 10, never logged, never returned | `OTP-02` — no 6-digit code appears in any response body; the security matrix proves the fixed dev code cannot answer a genuine challenge |

**Consequence stated plainly (RR-01, P1 environment):** because no SMS provider is
configured and OTP codes are hashed, **a patient cannot complete app login in this
environment**. The platform is truthful about it; the workaround for owner QA is documented
in `TEMP-QA-ACCESS.md` rather than papered over with a fake code path.

## 5. Product claim vs implementation

| Claim (where it is made) | Implementation | Verdict |
|---|---|---|
| «لینک بازیابی ارسال شد … صندوق ورودی ایمیل خود را بررسی کنید» — patient app `ForgotPasswordScreen`, with unit tests asserting that success view | `POST /auth/forgot-password` → **404**; the route is absent from the live OpenAPI document; there is no reset token, no reset endpoint and no recovery-link email anywhere in the backend | **WAS A FAKE SUCCESS — FIXED (RV-14, `d9e3f69`).** The screen now states the capability is unavailable and routes to the OTP login that works; the mocked-success tests were replaced by 5 tests pinning the truthful behaviour, including "no auth endpoint is called at all" |
| `phase 12 ok` — panel commit `89b9bbc`, the tip of the phase roadmap | 16 files tracked twice under `Admin/` and `admin/`, router importing both spellings; broken on case-insensitive filesystems | **CLAIM NOT SUPPORTED — FIXED (RV-08, `3fff3b0`)** with a repo check pinning the invariant |
| Backend unit suite green per phase reports | **14 failing suites / 76 failing tests** at baseline | **CLAIM NOT SUPPORTED — FIXED (RV-17, `9094d91`)** by aligning drifted specs to the real contract, without weakening an assertion |
| "fail-closed" CORS banner printed at startup (`CORS_ORIGINS=(empty - reject all)`) | the installed callback allowed everything when the list was empty | **BANNER WAS A LIE — FIXED (RV-09, `dfe2078`)** |
| `/communication` described in one spec text as a 501 stub | the module has a forward-declared DTO and an **empty controller**; `GET /communication` → **404** | **DOCUMENTATION MISMATCH — OPEN (RR-06, P3).** The code itself is honest (the DTO comment says "not implemented in V1"); the spec text is not |
| Panel `openapi/openapi-v1.yaml` presented as the contract the panel is gated on | the snapshot has **273** paths; the live API has **272** — the extra one is the phantom `/communication` | **STALE GATE — OPEN (RR-05, P3).** No panel declaration depends on the phantom path (all 114 are served), so there is no live impact |
| Dashboards show real numbers | no hard-coded metrics exist in `pages/Dashboard` or `pages/Admin/analytics` (literal numbers appear only in test fixtures); `AdminAnalyticsPage` "never draws a fake zero on a failed/unavailable request" | **HONEST** |
| "The REAL unread-notification badge" (panel `Topbar.jsx`) | badge is driven by the notifications endpoint; no fake counts in source | **HONEST** |
| App content surfaces | an unseeded content surface returns an **empty list**, verified live (`CONT-03`); skeletons carry no lorem/placeholder content; no invented illustration | **HONEST** |
| App support categories | `CreateTicketScreen` "NEVER invents category ids or a fake default"; categories are staff-gated and the screen says so when unavailable | **HONEST** |
| App connection/clipboard UX | the fake «کد کپی شد» toast was removed because there is no clipboard call | **HONEST (already repaired upstream)** |
| App "Pro" state | `proStore` refuses to invent a URL and a fake response; `pro/types` documents that a fake billing endpoint "would be worse than an honest one" | **HONEST** |
| Writes really write | a ticket created through `POST /support/tickets/` with an `Idempotency-Key` **appears in the owner's own list** (`SUP-DUAL-07`, matched by `conversation_id`), and a replay with the same key does **not** create a second row | **VERIFIED END TO END** — success is not reported without a persisted effect |

## 6. Test-only vs production classification

* **Test-only constructs are legitimate and were excluded from the production verdict**:
  `jest.fn()` mocks, `__mocks__` trees, fixture literals (e.g. `total: 12` in
  `AdminAnalyticsPage.test.jsx`), and the harness's own forged/tampered JWT builders
  (`qa/lib.mjs` `forgedToken()` signs with the literal `'not-the-real-secret'` — that is a
  negative control, not a bypass).
* **One class of test fakery was treated as a defect anyway**: tests that mock a
  *nonexistent backend route* to resolve and then assert a user-visible success message
  (RV-14). That is not "test-only" — it is a false claim about the product, encoded in a
  test, and it hid a P1 dead end. It was deleted and replaced.

## 7. Residual truthfulness risks

| ID | Risk | Sev |
|---|---|---|
| RR-05 | Panel's contract gate validates against a **stale snapshot** (273 vs 272 paths), so it cannot detect live drift; the one drifted path is a phantom | P3 |
| RR-06 | `/communication` documented as 501 while actually 404 (empty controller) | P3 |
| RR-07 | **0 / 334** operations document a `401` response although guards return it — the document under-states the real contract | P3 |
| RR-09 | `Math.random()` for non-secret ids (7 sites) — no fake, but not a CSPRNG | P3 (accepted) |
| RR-01 | No provider configured: everything outbound is honestly `FAILED / PROVIDER_NOT_CONFIGURED`, which makes the patient app unreachable until credentials exist | **P1** (environment) |

## 8. Verdict on Stage 3

**Zero production fakes.** Across 100 production-code hits in three repositories, nothing
simulates work, fabricates an identifier that implies delivery, renders invented data, or
reports success it did not earn. The two fakes that *did* exist were both found and fixed
during this engagement:

1. a **client-side fake success** — the forgot-password screen promising a recovery email
   the platform cannot send (RV-14, P1, fixed `d9e3f69`);
2. **provider fake success** — SMS/push stubs that previously returned `ACCEPTED` with
   fabricated message ids. Those were already repaired in the codebase before this audit
   and were re-verified here in source **and** over live HTTP.

Everything else that could look like a fake is either an env-gated door that is verifiably
closed, a `NOT_IMPLEMENTED` that says so out loud, or a comment explaining why a fake was
removed.
