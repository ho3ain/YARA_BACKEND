# BUILD REPORT — Final Owner Manual QA Runbook

**Deliverable built:** `docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md`
**Audience of that deliverable:** the product owner, non-technical, executing manual QA alone.
**Audience of this report:** whoever maintains the repositories and the release docs (technical).
**Date:** 2026-09-16
**Author role:** Release QA Documentation Agent
**Language policy:** runbook = Persian prose, technical identifiers untranslated (routes, status
codes, `X-Request-Id`, enum values, emails). This report = English, consistent with the other 16
release deliverables.

---

## 1. What was produced

| Item | Value |
|---|---|
| Runbook path | `salamat_backend/docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md` |
| Size | 4,632 lines / ~316 KB |
| Test cases | **242**, every one in the mandated 10-field template |
| Waves | 0–12 (13 execution waves) |
| Severity distribution | P0 = 115 · P1 = 79 · P2 = 35 · P3 = 13 (machine-counted) |
| Condensed critical path | §3.2 — 46 named tests for a one-day pass |
| Sections | 0–11 + appendices A–D |
| Evidence marking | 🟢 **Z** = live-verified during the release audit · 🔵 **C** = read from current code · ❓ **U** = unknown / not verifiable in this environment |
| Test-ID prefixes | `ENV` `AUTH` `NAV` `ADM` `SUP` `PHR` `DOC` `APP` `JRNY` `SEC` `FAIL` `UX` `TRUTH` `REG` |

### 1.1 Test inventory (machine-verified, see §7)

| Wave | Prefix | IDs | Count |
|---|---|---|---:|
| 0 Environment | `ENV` | 001–012 | 12 |
| 1 Authentication | `AUTH` | 001–016 | 16 |
| 2 Navigation | `NAV` | 001–008 | 8 |
| 3 Admin workspace | `ADM` | 001–018 | 18 |
| 4 Support | `SUP` | 001–016 | 16 |
| 5 Pharmacy | `PHR` | 001–014 | 14 |
| 6 Doctor | `DOC` | 001–010 | 10 |
| 7 Patient app | `APP` | 001–062 | 62 |
| 8 Cross-platform journeys | `JRNY` | 001–008 | 8 |
| 9 Security & privacy | `SEC` | 001–020 | 20 |
| 10 Failure & recovery | `FAIL` | 001–018 | 18 |
| 11 UX / RTL / a11y | `UX` | 001–018 | 18 |
| 11 Truthfulness | `TRUTH` | 001–012 | 12 |
| 12 Final regression | `REG` | 001–010 | 10 |
| | | **Total** | **242** |

Contiguity and uniqueness were checked programmatically: no duplicates, no gaps, and the
master map in §3 of the runbook matches the actual counts exactly.

---

## 2. Method and authority order

The runbook was written from the repositories **as they are now**, not from the roadmap or from
previous release reports. Authority order used whenever two sources disagreed:

1. **Executable code** (entities, DTOs, guards, services, state machines, navigators, screens)
2. **OpenAPI contract** (`salamat_panel/openapi/openapi-v1.yaml`, 273 paths; live API during the
   audit returned 272)
3. **DB schema / migrations** (40 migration files, 101 entities)
4. **Automated tests** (158 backend specs, 39 panel tests, 88 app tests)
5. **Routing / UI** (49 panel route declarations, 29 sidebar items, 86 app route constants, 74 app screens)
6. **Release reports** (the previous 16 deliverables — treated as *claims to verify*, never as evidence)
7. **Old roadmap** (lowest authority; explicitly demoted because phases 1–12 describe the *panel*
   roadmap only, while the patient app predates them)

Every expectation sentence in the runbook carries one of the three evidence marks so the owner can
tell "verified on a running system" from "read from code" from "unknown". Nothing was promoted to
🟢 Z unless it had actually been observed live during Stages 1–4.

### 2.1 Environment constraint during this build (disclosed in the runbook header)

At build time the sandbox had **no running services**: `node_modules` and `dist` were absent in all
three repos, and PostgreSQL :5432, Redis :6379 and Backend :3000 were all closed. Therefore:

* Claims already live-verified during Stages 1–4 (246 automated checks at commit `16abdad`, plus the
  targeted HTTP probes recorded in `RELEASE-AUDIT-REPORT.md`) are reused and marked 🟢 Z.
* Claims derived only from reading the current code are marked 🔵 C.
* Anything needing a live run that was never observed is marked ❓ U and turned into a test the owner
  must perform, rather than being asserted.

No behaviour was invented to make the document look complete. This is stated verbatim in the runbook
header.

---

## 3. Requirement → location compliance matrix

Every mandated section of the master prompt is present. Mapping:

| Mandated content | Runbook location |
|---|---|
| Header: product, title, version, date, 3 repo commits, environment, status, "generated from current repo verification" | Lines 1–16 |
| Evidence legend (Z / C / U) | "منبع هر «انتظار» از کجاست؟" |
| Fixed test template + PASS-without-evidence ban | "قالب هر تست", "قواعد ثبت نتیجه" |
| Status-code table in plain language | "جدول کدهای وضعیت" |
| §0 Full environment setup: verified commands, Node/PG/Redis versions, backend/panel/app startup, mandatory env vars, `.env.example`, DB init, synchronize-vs-migrations distinction (+ probe command), ports/URLs/Swagger/no-health-endpoint, how to verify each service is alive, seed command, owner-only blockers | §0.1–§0.7 |
| Test-accounts table (real roles only, no invented credentials, secrets out of git) | §1.1–§1.5 |
| Test data: exists / owner-created / must-not-exist / transient + ordering | §2.A–§2.D |
| Master test map with real counts | §3 |
| Backend/API route inventory, roles/org-scope/permissions/sensitivity, expected success+errors, audit/notification/idempotency, covered-by-UI vs automated | §4.1–§4.4 + §5 |
| State machines (all real ones) | §4.3 (ticket, refill, notification, connection, article/campaign, + the rest) |
| Error semantics & envelope | §4.4 |
| Panel coverage: every real route, all states, org isolation | Waves 2–6 (`NAV`, `ADM`, `SUP`, `PHR`, `DOC`) + `SEC-002/003/004` |
| Patient app comprehensive matrix (auth, onboarding, today, treatment, progress, reminders wizard, notifications, Jalali calendar, care network, support, content, profile, settings, deep links, offline, device, accessibility, RTL) | Wave 7 (`APP-001…062`) + route table at the head of wave 7 |
| Security/privacy boundaries | Wave 9 (`SEC-001…020`) |
| Truthfulness audit (no fake/sample) | Wave 11.2 (`TRUTH-001…012`) + Appendix B |
| Error matrix 400/401/403/404/409/422/429/500/501/offline/timeout/duplicate | Wave 10 table + `FAIL-001…018` |
| Notification testing: configured / simulated / accepted / delivered / failed | §6 + `ADM-016`, `APP-058`, `JRNY-008`, `FAIL-012`, `TRUTH-004` |
| Audit testing | §7 + `ADM-005/014`, `SEC-013`, `REG-009` |
| UX/visual checklist | Wave 11.1 (`UX-001…018`) |
| Execution waves 0–12 | Waves 0–12 |
| Cross-platform journeys | Wave 8 (`JRNY-001…008`) |
| Automated vs manual coverage | §5.1–§5.3 |
| Persian bug-report template, never include secrets | §8 |
| Severity levels + blocker rules + stop rules | §9.1–§9.4 |
| Troubleshooting | §10 |
| Final summary + release-decision checkboxes (owner decides GO) | §11.1–§11.6 |
| Documented discrepancies appendix | Appendix A (`D-01…D-09`) |
| No-fake final search with A–F classification, no auto-delete | Appendix B |
| 20-question self-audit | Appendix C |
| Repo state at generation time | Appendix D |

---

## 4. Evidence base actually consulted (per repository)

### 4.1 `salamat_backend` @ `82469e5`

* **Enums:** `grep -rho "export enum [A-Za-z]*" src | sort -u` → **59** exported enums. These drove
  §4.3 (notification channels/statuses/types/priorities, connection request/status, caregiver
  permissions, article/campaign status, adherence, reminder occurrence/status, measurement plan,
  routine, patient status, share-code status, export status, health-connector status incl.
  `unavailable_on_build`, drug-interaction severity, medication intake, consent purpose/source).
* **Entities/controllers:** 101 `*.entity.ts`, 76 `*.controller.ts`, 40 migrations.
* **Support domain:** `SUPPORT_TICKET_STATUSES = [NEW, OPEN, IN_PROGRESS, WAITING_USER, RESOLVED, CLOSED]`
  (declared as a const array in `chat-conversation.entity.ts`, **not** as an enum — an enum-name guess
  such as `TicketStatus` does not exist); `MESSAGE_VISIBILITIES = [CUSTOMER, INTERNAL, SYSTEM]`
  (three audiences, not two); `SUPPORT_TICKET_TRANSITIONS` full graph; reopen window
  `SUPPORT_REOPEN_WINDOW_DAYS = 7`; escalate/reopen require supervisor + `support.ticket.escalate`;
  resolve requires a written summary; concurrency guard is an atomic `UPDATE … WHERE status = :expected`
  with 0-affected-rows ⇒ `409 TICKET_CHANGED`; audit row + domain history commit in the same transaction.
* **Refill domain:** `REFILL_TRANSITIONS` (`PENDING→APPROVED|REJECTED`, `APPROVED→FULFILLED|REJECTED`,
  `REJECTED`/`FULFILLED` terminal, `FULFILLED` irreversible ⇒ `409`), illegal ⇒ `400`, concurrent ⇒
  `409 REFILL_CHANGED`, unique index `UQ_refill_requests_pending_patient_medication` (one pending per
  patient-medication). Statuses such as `INFO_REQUESTED`/`READY` do **not** exist in code and were
  deliberately not documented.
* **Caregiver permissions:** the full 14-value vocabulary.
* **Pharmacy:** prescription status `pending|filled|partially_filled|cancelled`; staff roles
  `pharmacist|staff` with status `active|suspended`.
* **Auth/HTTP surface:** no liveness/readiness controller anywhere (`/health/*` is the patient
  health-connection domain: `/health/connector`, `/health/observations`, `/health/connector/{provider}`);
  no `/api` prefix on the API, Swagger at `/api/docs` + `/api/docs-json`; `request-id.middleware.ts`
  + `all-exceptions.filter.ts` give `X-Request-Id` and the `{code,message}` envelope; `422
  UNPROCESSABLE_ENTITY` is mapped but Nest returns `400` for validation, so `422` never occurs;
  `500 → INTERNAL_ERROR`; dev-login fail-closed (`404 DEV_LOGIN_DISABLED` unless `AUTH_DEV_BYPASS`).
* **DB synchronize policy:** `src/config/db-synchronize.policy.ts` — production/unknown env never
  synchronizes (even with `DB_SYNCHRONIZE=true`), development/test only when true. `.env.example`
  ships `DB_SYNCHRONIZE=true` for convenience; the runbook documents the destructive semantics and a
  read-only TypeORM `dropX` probe command to run **before** enabling it on a database that holds data.
* **QA tooling:** `qa/lib.mjs`, `qa/seed-qa-accounts.mjs` (10 accounts, `QA <Role><Org>` names,
  `yara-qa.example.com` domain, `0600` credentials file, refuses to run under `NODE_ENV=production`),
  `qa/release-security-matrix.mjs` (85 checks), `qa/release-functional-matrix.mjs` (161 checks).
  `qa/out/` is currently empty, so all run-specific ids are deliberately **not** hard-coded in the
  runbook — the owner reads them from the manifest at run time.

### 4.2 `salamat_panel` @ `3fff3b0`

* `src/auth/access.js` → `WORKSPACES`: admin → `/admin` «مدیریت پلتفرم», support → `/support`
  «پشتیبانی», pharmacy → `/pharmacy` «داروخانه», doctor → `/doctor` «پزشک»; each workspace is
  single-role; `defaultWorkspacePath(role) ?? "/403"` explains the patient/caregiver landing.
  `usePermission` requires **all** codes, fail-closed.
* `src/router/index.jsx` → 49 `path=` declarations, incl. detail routes not in the sidebar
  (`/admin/users/:userId`, `/admin/content/new`, `/admin/content/articles/:id`,
  `/support/tickets/:ticketId`, `/pharmacy/prescriptions/:id`, `/pharmacy/customers/:patientId`,
  `/doctor/patients/:id`, `/doctor/messages/:conversationId`), public `/login` + `/register`,
  `/403`, catch-all `*`, and legacy pharmacy redirects.
* Guards per route: `RequireAuth` → `RequireRole(WORKSPACE_BY_KEY.x.roles)` → `RequirePermission`
  where declared. Permission codes actually used: `admin.overview.read`, `users.read`, `audit.read`,
  `orgs.read`, `support.category.manage`, `org.verify`, `doctor.conversation.read`,
  `doctor.patients.view`. Pharmacy routes are role-guarded **without** extra permission codes — the
  runbook calls this out because it raises the value of the org-isolation tests in that workspace.
* `src/components/layout/Sidebar.jsx` → 29 real Persian labels (admin 12 + راهنما, pharmacy 8,
  support 3, doctor 4) reproduced verbatim in the runbook so the owner can compare label-by-label.
* Pages: 41 `.jsx` (excl. tests) + 39 `.test.jsx`. Real UI vocabulary was harvested from the pages
  themselves (e.g. audit «خروجی CSV آماده شد.»/«تهیهٔ خروجی ناموفق بود.»; verification queue
  «رد پرونده بدون نوشتن دلیل مجاز نیست.»; notifications channel statuses incl. «پذیرفته‌شده توسط
  ارائه‌دهنده (تحویل تأیید نشده)» vs «تحویل‌شده (تأیید ارائه‌دهنده)»; ticket detail «این تیکت تغییر
  کرده است؛ برای ادامه به‌روزرسانی کنید.»; refill «این درخواست توسط کاربر دیگری تغییر کرده است؛
  فهرست تازه‌سازی شد.»; pharmacy customers `pharmacy.customer.pii.read` gate; staff invitation
  messages; user-detail mandatory «دلیل دسترسی (الزامی)» with `MISSING_ACCESS_REASON` /
  `HEALTH_ACCESS_DENIED` / `USER_ERASED`).
* `openapi/openapi-v1.yaml` — the only persisted full route inventory (336 KB, 273 paths) and the
  source of the per-prefix distribution table in §4.1 of the runbook, including the phantom
  `/communication`.
* `src/api/client.js` propagates `X-Request-Id` (ops-124), which is why the bug template requires it.

### 4.3 `salamat_patientApp` @ `d9e3f69`

* `src/navigation/routes.ts` → 86 route constants across Root/Auth/Tabs/Today/Progress/Support/
  Content/Treatment/Reminder/Account/Settings/Pro/CareNetwork, plus the documented **phase-route
  rule** (Root.Loading/Intro/Auth/Pin/Account/CareNetwork/Progress/Main are mounted only while their
  phase is active; transitions are store-driven, never `navigate()`-driven). The runbook reproduces
  this as a table so the owner knows what exists.
* `src/navigation/mainTabs.ts` → four tabs in logical order امروز → پشتیبانی → درمان → پروفایل,
  mirrored by hand (`MAIN_TAB_BAR_DIRECTION`, no `I18nManager.forceRTL` anywhere in the app) — this
  is why `APP-062`/`UX-004` test tab order explicitly. Health Progress is deliberately **not** a tab
  (reached from the Profile hub) and the runbook says so to prevent a false FAIL.
* 74 screen files, 88 test files. Persian UI strings harvested from Login, Pin, Intro, Onboarding,
  Today, ReminderOccurrenceDetail, Treatment, Progress Online/Granted/Export, CareNetwork,
  SettingsHub, Security, DataExport, NotificationSettings, ConsentSettings, HealthConnect, Pro.
* Jalali/fa-IR handling is real: 62 `jalali` + 6 `fa-IR` references — `APP-025` tests it including
  the month/year boundary risk.
* `SettingsHubScreen` groups/rows reproduced verbatim («نمایش», «یادآوری», «حساب و امنیت»,
  «دسترسی‌ها و اتصال‌ها», «معرفی»).
* Pro: `proStore.ts` and the route comment confirm there is **no** subscription/billing backend and
  no purchase route → `TRUTH-009` asserts the honest landing, not a paywall.
* Deep links: no `linking` configuration anywhere in `src/navigation`; only `scheme="patienntapp"`
  (misspelled) in `app.json` → documented as ❓ U in `APP-061` and as `D-02`. Notification-tap
  routing **does** exist (`src/app/bootstrap/useAppBootstrap.ts`, `src/app/offline/localNotifications.ts`)
  and is what `APP-058` step 6 tests; content CTA kinds include the honest
  `ACTION_DISABLED`/`PRODUCT_UNAVAILABLE` states tested by `TRUTH-008`.
* `RV-14` regression (fake recovery-promise screen) is asserted in `AUTH-016` including the
  "no network request to `/auth/forgot-password`" check; `RV-01` (dev OTP `123456`) is asserted in
  `AUTH-014` and `APP-004`; `RV-09` (empty CORS allowlist must close) in `ENV-007`; `RV-10`
  (silent boot hang must be loud/fatal) in `ENV-003` and `FAIL-011`; `RV-12` (in_app rows are
  terminal, never re-dispatched as "delivered") underpins `TRUTH-004`.

---

## 5. Discrepancies recorded (Appendix A of the runbook)

| ID | Finding | Classification | Action taken in the doc |
|---|---|---|---|
| D-01 | `/communication` exists in the panel OpenAPI snapshot (273 paths) but not in the live API (272); controller empty, `GET` ⇒ 404 | Documentation drift, not a lost feature | Documented; owner counts paths in `ENV-004`; no product change |
| D-02 | `app.json` `scheme="patienntapp"`, `name`/`slug="patiennt-app"` (double n) | Upstream typo | Documented, deliberately **not** changed (would break any existing links); flagged as a product decision |
| D-03 | No health/readiness endpoint exists anywhere | Real gap | `ENV-003`/`ENV-011` define the substitute aliveness check (`401` on `/auth/me` + `/api/docs-json`) |
| D-04 | `401` not documented for some paths in the snapshot | Documentation drift | `FAIL-002` is graded against runtime, not the snapshot |
| D-05 | patient/caregiver landing on `/403` in the panel | By design | `AUTH-008/009` mark it as the expected outcome |
| D-06 | App login is OTP-only; «ورود بدون رمز عبور» *is* the OTP path | By design + environment blocker | `§0.7` gives the owner two explicit choices (real SMS provider, or non-production dev bypass) |
| D-07 | `.env` is tracked upstream in the patient app (only `EXPO_PUBLIC_API_BASE_URL`, secret-free) | Hygiene issue, no secret leak | Documented; left untouched deliberately |
| D-08 | `422` mapped in the exception filter but never produced | Runtime truth vs code intent | `FAIL-006` tells the owner to expect `400` |
| D-09 | Old roadmap phases treated as completeness proof | Scope error in prior docs | Wave 7 audits the app independently (62 tests) |

No discrepancy was hidden, smoothed over, or "fixed" by changing product behaviour. Nothing was
auto-deleted.

---

## 6. No-fake sweep (Appendix B of the runbook)

Fresh sweep across all three repos (`src` + `qa`) for `lorem ipsum`, `fake`, `dummy`, `sample data`,
`placeholder data`, `mockData`, `hardcod`, plus Persian equivalents. Result classification:

| Class | Meaning | Outcome |
|---|---|---|
| A | Negative declaration — a comment stating that no fake data/success exists here | The overwhelming majority of hits (e.g. `No Mock. No Fake. Real Backend only.`, `no fake providers`, `never draws a fake zero on a failed request`, `a metric without a fake destination`, `no fake controls`). **Kept** — removing them raises regression risk |
| B | Test-only mocks/fixtures | `backend/src/modules/medication/test-utils/mock-repository.ts` (imported only by `*.spec.ts`) and `app/src/features/content/testing/contentFixtures.ts` (imported only by `*.test.tsx`) — verified by importer search. **Kept** |
| C | Clearly-labelled QA seed data | `qa/seed-qa-accounts.mjs`: names `QA <Role><Org>`, domain `yara-qa.example.com`. **Kept** |
| D | Honest "not implemented / not configured" UI copy | «به‌زودی اضافه می‌شود», «فرستندهٔ پیامک پیکربندی نشده است», «ماژول Health Connect را ندارد», `501 NOT_IMPLEMENTED`. **Kept** — asserted by `TRUTH-010` |
| E | Fake data in a runtime path | **None found.** The only non-comment runtime hit is an inline comment in `TodayScreen.tsx` that itself says "no fake controls" |
| F | Junk / dead code / leftover scaffolding | **None found** in `src` of the three repos |

One piece of junk *created during this build* was caught and removed: a zero-byte
`FINAL-OWNER-MANual-QA-RUNBOOK-FA.md` (mis-cased filename) produced by a failed shell redirect.
`git status` is clean apart from the two intended new documents.

---

## 7. Verification performed on the document itself

These checks were run programmatically after writing, not eyeballed:

1. **Test count / contiguity / uniqueness** — per-prefix extraction of `^### <PREFIX>-<NNN>`;
   242 unique ids, no gaps, first=001 and last=count for every prefix; duplicates query returned empty.
2. **Master-map consistency** — the §3 table was written first with planned counts and then
   re-checked against the actual counts; all 14 rows match (12/16/8/18/16/14/10/62/8/20/18/18/12/10 = 242).
3. **Template completeness** — a block parser asserted that all 242 tests contain
   `**هدف:**`, `**سطح اهمیت:**`, `**حساب…`, `**مراحل:**`, `**انتظار:**`, `**نباید رخ دهد:**`,
   `**Evidence:**` and the exact `**نتیجه:** [ ] PASS [ ] FAIL [ ] BLOCKED [ ] N/A` line.
   Result: *ALL 8 TEMPLATE FIELDS PRESENT IN EVERY TEST*. Two defects found and fixed by this check:
   3 occurrences of the typo «نباید رخ نباید» and 8 `REG-*` tests missing the negative-expectation
   field.
4. **Cross-reference integrity** — stale internal references fixed: `بخش ۲۹` → `بخش ۱۰`
   (troubleshooting), `(بخش ۷)` → `(یادداشت ابتدای موج ۷)` for the Progress-tab note, and the
   self-audit pointer to the error matrix.
5. **Non-Persian contamination** — CJK characters that had leaked into four lines
   (`明文`, `目标`) were found by direct string search and replaced with Persian equivalents.
6. **Secret scan** — searched for `ghp_`, `password=`, secret variable *values*, connection strings,
   OTP/PIN literals. Only variable **names** appear (`DB_PASSWORD`, `JWT_ACCESS_SECRET`,
   `MEDICAL_DATA_KEY`) in the setup table and in `ENV-012`'s "must not appear" list. No value, no
   token, no QA password, no real phone number.
7. **Run-specific data** — no `run_id`, UUID, email local-part or credential is hard-coded; the
   owner reads them from `qa/out/qa-manifest.json` / `qa-credentials.json` at run time (§1.1).
8. **Placeholder scan** — no `TODO`/`TBD`/`FIXME`/`XXX` left in the document (the single `TODO: remove`
   occurrence is quoted text inside Appendix B's class-F definition).
9. **Severity distribution counted, not estimated** — P0 = 115, P1 = 79, P2 = 35, P3 = 13 (sum 242).
   The first draft of §3 carried an *estimated* "96 mandatory tests" figure; the self-check replaced it
   with the machine-counted distribution (§3.1) and added a curated 46-test condensed critical path
   (§3.2) whose ids were verified to exist and be unique.
10. **Cross-referenced test ids** — every `ID-nnn` mentioned anywhere in prose (preconditions,
   journeys, troubleshooting, appendices) was checked to resolve to a real test header; the only
   stale reference found was a nonexistent `ENV-013`, which was rewritten to point at §0.7.

---

## 8. Self-audit: the 20 questions

The owner-facing answers live in Appendix C of the runbook. Technical summary:

| # | Question | Answer |
|---|---|---|
| 1 | Were all three repos inspected at a known commit? | Yes — `82469e5` / `3fff3b0` / `d9e3f69`, recorded in the header and Appendix D |
| 2 | Is every executable command real? | Only commands derived from actual `package.json` scripts, real repo tooling, or previously executed live probes; unverifiable ones are marked ❓ U |
| 3 | Any invented route/endpoint? | No — path inventory comes from the committed snapshot and the live `272` count |
| 4 | Are menu/page labels from code? | Yes — `Sidebar.jsx`, `router/index.jsx`, `mainTabs.ts`, `routes.ts`, page sources |
| 5 | Are state machines read from code? | Yes — ticket + refill transition tables from their services; the rest from enums |
| 6 | Are roles real? | Yes — six real roles; patient/caregiver panel exclusion documented as by-design |
| 7 | Any credential in the doc? | No — only the *location* of the credentials file plus the non-disclosure rule |
| 8 | Are secrets banned from bug reports? | Yes — §8 clause 12, explicit list |
| 9 | Fixed template everywhere? | Yes — machine-verified for all 242 |
| 10 | Negative expectation everywhere? | Yes — machine-verified for all 242 |
| 11 | Evidence defined everywhere? | Yes, and PASS-without-evidence is banned in the header |
| 12 | Negative/edge/permission/privacy/failure/recovery covered? | Yes — waves 1, 9, 10 plus embedded negatives in waves 3–7 |
| 13 | Full error matrix? | Yes — 400/401/403/404/409/422/429/500/501 + offline + timeout + duplicate |
| 14 | Notifications split configured/simulated/accepted/delivered/failed? | Yes — §6 five-question table + `TRUTH-004` golden rule |
| 15 | Audit tested? | Yes — §7 seven-property table incl. "no UI path to mutate an audit row" |
| 16 | Automated vs manual split clear? | Yes — §5, incl. the 246 automated checks and the "never fewer" rule in `REG-010` |
| 17 | Patient app audited independently of the panel phases? | Yes — 62 tests built from the app's own navigators/screens, not from the roadmap |
| 18 | Unknowns marked honestly? | Yes — ❓ U for OS deep links; `DOC-008` flagged "needs a product decision" |
| 19 | No-fake search done and classified without auto-delete? | Yes — Appendix B, classes A–F, E and F empty |
| 20 | Discrepancies recorded? | Yes — Appendix A, D-01…D-09 |

---

## 9. Known limitations of this document

1. **Not a substitute for a live re-run.** Anything marked 🟢 Z was verified during Stages 1–4 on a
   running system that is now down. If the owner's environment differs (different Node/PG minor
   version, different OS), the setup section may need adjustment; the runbook tells them to record
   the actual values in `ENV-*` evidence rather than trust the document.
2. **OTP delivery cannot be verified end-to-end** without an SMS provider. The runbook converts this
   into an explicit owner decision (§0.7) and grades only the *truthfulness* of the messages.
3. **Counts of automated tests** (jest suites per repo) are intentionally not asserted as numbers;
   `REG-010` instructs the owner to read them from the actual run output. The only numbers asserted
   are the two QA matrices (85 + 161 = 246), which are counted from the matrix sources.
4. **Panel/app UI copy may change** after this commit. The runbook's rule (Appendix D) is that code
   wins over the document, and any new discrepancy must be appended to Appendix A rather than
   silently ignored.
5. **`DOC-008`** (what a suspended/rejected doctor can still access) is not explicitly specified in
   code; it is written as a BLOCKED-with-product-question test rather than guessed.

---

## 10. Repository state at generation time

| Repo | Branch | HEAD | Working tree | New files |
|---|---|---|---|---|
| `salamat_backend` | `main` | `82469e5` before this work → `a5c705a` (runbook) → the commit containing this report | clean apart from the two new documents, which are now committed | `docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md` (commit `a5c705a`), `docs/release/FINAL-OWNER-QA-RUNBOOK-BUILD-REPORT.md` (this commit) |
| `salamat_panel` | `main` | `3fff3b0` | clean | none |
| `salamat_patientApp` | `main` | `d9e3f69` | clean | none |

No product code was modified while building this documentation. No test was weakened, skipped or
deleted. No secrets were written to any file, and the git credential configuration remains empty
(no token stored in `.git/config` or any tracked file); the remote is configured tokenless.

**Push status at the time of writing:** `git push origin main` could not authenticate — no GitHub
credential exists in this environment, and the two tokens pasted earlier in the conversation were
flagged as compromised and should be revoked, not reused. Both commits therefore sit on the local
`main` (`a5c705a`, then this one) and are a clean fast-forward over the pushed `82469e5`; they can be
pushed as soon as a valid credential is supplied. Nothing was force-pushed and no remote branch was
altered.

---

## 11. How to re-verify the claims in this report

```bash
# test inventory, contiguity, duplicates
grep -o "^### [A-Z]*-[0-9]\{3\}" docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md | sort | uniq -d   # expect: empty
grep -o "^### [A-Z]*-[0-9]\{3\}" docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md | wc -l      # expect: 242
# (the \{3\} matters: the loose pattern also matches the "### TEST-ID — عنوان" template example)

# template completeness (هدف / اهمیت / حساب / مراحل / انتظار / نباید / Evidence / نتیجه)
grep -c "نباید رخ دهد:" docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md                        # expect: 242

# severity distribution (expect P0=115, P1=79, P2=35, P3=13)
grep -o '^\*\*سطح اهمیت:\*\* *\*\*P[0-3]\*\*\|^\*\*سطح اهمیت:\*\* *P[0-3]' \
  docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md | grep -o 'P[0-3]' | sort | uniq -c

# secret scan (expect only variable NAMES, never values)
grep -nE "ghp_|postgres://[^ ]*:[^ ]*@|-----BEGIN" docs/release/FINAL-OWNER-MANUAL-QA-RUNBOOK-FA.md

# source-of-truth counts quoted in §4 of this report
grep -rho "export enum [A-Za-z]*" src | sort -u | wc -l            # 59   (backend)
find src -name "*.entity.ts" | wc -l                               # 101
ls src/migrations/*.ts | wc -l                                     # 40
grep -c 'path="' ../salamat_panel/src/router/index.jsx             # 49
grep -c 'label:' ../salamat_panel/src/components/layout/Sidebar.jsx # 29
grep -cE '^\s+[A-Za-z]+: "' ../salamat_patientApp/src/navigation/routes.ts  # 86
find ../salamat_patientApp/src/features -name "*Screen.tsx" | grep -v test | wc -l  # 74
```

If any of these numbers differ when you run them, the repositories have moved since this document was
written: re-read the affected runbook section against the code before executing it, and append the
finding to Appendix A.

— end of build report —
