# RELEASE PLATFORM INVENTORY (Stage 1)

Independent inventory of the YARA platform as it exists at the recorded HEADs. Every
number below was produced by a command in this workspace or by an observed HTTP/DB
response — not copied from a phase report.

* Backend `salamat_backend` @ `f2175bc`
* Panel `salamat_panel` @ `3fff3b0`
* Patient App `salamat_patientApp` @ `d9e3f69`

---

## 1. Backend — codebase inventory (static, counted)

| Dimension | Count | How counted |
|---|---|---|
| Controllers | **76** | `*.controller.ts` under `src/` |
| Services | **213** | `*.service.ts` under `src/` |
| Modules | **34** | `*.module.ts` under `src/` |
| Entities | **101** | `*.entity.ts` under `src/` |
| Migrations | **39** | `src/migrations/*.ts` (after the Jest-spec file stopped being globbed — RV-03) |
| Spec files | **158** | `*.spec.ts` (2 suites are DB-gated skips) |
| Guard files | **7** | `src/**/*guard*.ts` |
| `@UseGuards` sites | **88** | static grep |
| `@RequirePermissions` sites | **42** | static grep |
| `@Roles` sites | **100** | static grep |
| `@Public` sites | **0** | static grep — nothing opts out of the global guard by decorator |
| Cron sites | **9** | `@Cron` / scheduler registrations |
| Queue processors | **4** | BullMQ/queue processor classes |
| `@Throttle` sites | **32** | static grep |
| Idempotency touch-points | **214** | idempotency-key handling sites |
| Audit touch-points | **534** | audit-record write sites |

## 2. Backend — live API surface (observed from the running instance)

The OpenAPI document was fetched twice from the live process (`/api/docs-json`) and both
fetches were byte-identical: **272 paths / 334 operations**. The runtime route map matches
it **1:1** — zero undocumented routes, zero phantom routes.

**Methods:** GET 142 · POST 128 · PATCH 40 · PUT 8 · DELETE 16

**Security declarations:** 327 of 334 operations declare a security requirement; 7 do not
(the public auth endpoints). This is the post-fix state — before `57fb7e9` only 259 did,
and 68 of the remaining 75 were guarded at runtime by `JwtAccessGuard`, i.e. the document
under-declared the contract (RV-16, P3, fixed).

**Response documentation gap (still open, P3):** `403` is documented on 12 operations,
`401` on **0** — yet 401 is what the guards actually return for a missing/invalid token
(verified live). Logged as RR-07.

**Tags (41), by operation count:**

| Tag | Ops | Tag | Ops | Tag | Ops |
|---|---|---|---|---|---|
| content-admin | 43 | medication | 26 | account | 22 |
| content | 40 | support | 19 | progress | 13 |
| reminder-core | 14 | auth | 12 | patient-profile | 11 |
| prescription | 10 | pharmacy | 12 | measurement | 8 |
| ConnectionRequest | 7 | symptom-logs / symptoms | 3 / 7 | admin-users / admin-organizations | 6 / 6 |
| notification(s) | 5 (+2, +2 admin) | health | 5 | caregiver-profile | 5 |
| activity | 5 | routine | 5 | medication-adherence | 5 |
| reminder-core-admin | 6 | pharmacy-prescription | 6 | pharmacist-profile / doctor-profile | 4 / 4 |
| Connection | 4 | admin-verification | 3 | audit / doctor / admin / analytics / overview | 2 / 2 / 2 / 1 / 1 |
| devices | 1 | pharmacy-branch | 2 | measurement-analytics / activity-analytics / symptom-analytics | 1 / 1 / 1 |

**Route mounting (critical for clients):** there is **no global prefix**. `src/main.ts`
contains no `setGlobalPrefix`; only Swagger UI is mounted under `/api/docs`. Real
endpoints are at the root: `POST /auth/login`, `GET /auth/me`, `GET /support/tickets`.

## 3. Backend — roles, permissions, organizations

* **Roles (`UserRole`):** `admin`, `support`, `pharmacist`, `doctor`, `patient`,
  `caregiver`. All six were exercised live in Stage 2/4 with real seeded accounts.
* **Permission model:** `auth.role_permissions` is keyed **by role**;
  `PermissionsService.loadForUser()` resolves a user's permissions from their role alone.
  Verified in the database. Consequence: a permission code not granted to a role can never
  be held by a user in that role — the exact defect behind RV-06, where migration
  `1792000000001` seeded the eleven `support.*` codes to `admin` "as the reference grant"
  and deferred support staff to "real operational grants" that do not exist. Fixed in
  `606e88c`; the security matrix now shows support principals passing their own surfaces
  and being refused elsewhere.
* **Platform-admin model (by design, verified):** `admin` reads any organization's roster;
  there is no org scope on admin permissions. Recorded as an explicit design decision in
  the security matrix (`ORG` block), not as a leak.
* **Organization isolation:** staff principals of ORG_A are refused ORG_B rosters, tickets,
  ticket messages and customer context; the reverse direction is refused too; positive
  controls confirm own-org access works. 11 `ORG` checks, all PASS.
* **Access-reason auditing for sensitive health views:** an L2+ health view demands an
  audited `access_reason`; an invalid reason is refused even for an own-org ticket; a
  patient cannot reach another patient's health view even *with* a reason. Verified live.

## 4. Backend — data layer

* **Databases:** `salamat_application` (live application data, incl. the 10 seeded QA
  users) and `salamat_acceptance`.
* **Migration role:** `migrator` (separate from the application role).
* **Schema-sync posture:** `DB_SYNCHRONIZE` resolves **fail-closed** — it is false unless
  explicitly enabled, and never in production (RV-05 fix, `9d9a83b`).
* **Integrity indexes:** unique indexes that previously existed only as raw SQL in
  migrations are now declared on the entities (`chat-conversation`, `chat-message`,
  `notification`, `pharmacy`, …). Before the fix, `migration:generate` proposed dropping
  **109 constraints** (RV-02, P0).
* **Password hashing:** `bcrypt(password + per-user salt, cost 12)`; a spec-drift bug where
  the second factor compared `bcrypt.compare(password, hash)` without the salt is called
  out in the service and covered by tests.
* **OTP storage:** bcrypt-hashed (cost 10) in the verification record; the plaintext code
  exists only in memory and is never logged nor returned.

## 5. Backend — state machines and lifecycles (as observed)

| Domain | Observed states / transitions | Evidence |
|---|---|---|
| Support ticket | customer-visible list is scoped per patient; **status transitions are staff-only** — a patient attempting a staff transition is refused (403) | security matrix `RBAC` + `IDOR` rows, live |
| Support messages | dual-audience thread: `INTERNAL` notes are visible to staff and **excluded** from the customer view | 4 `PRIV` rows, live + DB inspection |
| Refill | `refill_in_progress` suppresses depletion reminders on **both** paths (per-intake and the six-hourly cron) | RV-13 fix `5a29627` + regression test |
| Notification dispatch | `pending → ACCEPTED / FAILED (+ error_code)`; `ACCEPTED` is **never** promoted to `DELIVERED` by a provider that only handed off to a transport; `in_app` rows are terminal and are not swept as "stuck" | provider services + RV-12 fix `180e9b4` |
| App-lock (PIN) | failures recorded per account even with no pre-existing settings row; 5th wrong PIN locks with a future cooldown; cooldown **grows** exponentially; a new session still sees the lockout; a verified unlock resets it | 6 `LOCK` rows, live |
| Content article | draft/scheduled/published; the publishing user is recorded for scheduled articles ("not a fake author") | entity documentation + content-admin surface |

Not enumerated exhaustively in this audit (and therefore **not claimed**): the full
transition table of every one of the 101 entities. The lifecycles above are the ones that
were exercised with real HTTP calls or covered by a fix.

## 6. Backend — throttling, idempotency, health, observability

* **Throttling:** 32 `@Throttle` sites. Verified live: ticket creation is throttled at its
  documented **20/min** per-route limit, and repeated failed logins produce **429** once the
  global budget is exhausted (2 `RATE` rows, PASS).
* **Idempotency:** verified live on ticket creation — first attempt accepted; replay with
  the same key does **not** create a second ticket; the same key with a **different body**
  is a conflict; creation **without** `Idempotency-Key` is refused (4 `IDEM` rows, PASS).
* **Health/observability:** the platform carries a `health` tag (5 operations) and an
  `audit` surface (2 operations, plus the panel's `/admin/audit` page); 534 audit
  touch-points write records. The diagnostics layer in the panel (ops-124) carries the
  backend request id into incidents, so a user-visible failure can be traced to a server
  log line.
* **Boot behaviour:** a failed bootstrap is now **fatal and loud** (non-zero exit + logged
  reason) instead of a silent hang (RV-10, `f2175bc`).
* **CORS:** an unconfigured allowlist **rejects** all browser origins (RV-09, `dfe2078`),
  matching the rule the startup banner already printed.

## 7. Panel inventory (`salamat_panel` @ `3fff3b0`)

| Dimension | Count / fact |
|---|---|
| Page components | **41** (`src/pages/**/*.jsx`, excluding tests) |
| Route paths | **42 absolute** (+7 relative child fragments) in `src/router/index.jsx` |
| Shared components | **32** |
| API endpoint wrappers | **163** in `src/api/endpoints.js` |
| Backend base URL | `REACT_APP_API_URL` only; **no** hard-coded URL anywhere in `src/` |
| Production build without an API origin | **fails closed** (ops-122) |
| Hard-coded metrics | **none** in dashboard/analytics pages (literals appear only in test fixtures) |
| Tests | **45 suites / 296 tests pass**; production build succeeds |
| Source-tree integrity | one canonical `src/pages/Admin` tree (28 files); a repo check pins the no-case-collision invariant |

Route families: `/admin/*` (users, organizations, verifications, content ×6, analytics,
audit, notifications, support), `/doctor/*` (patients, messages, thread, profile),
`/pharmacy/*` (customers, prescriptions ×3, refill-requests, staff, pharmacy-profile,
user-profile, dashboard), `/support/*` (tickets, ticket detail, faq), plus `/login`,
`/register`, `/help`, `/403` and a catch-all.

## 8. Patient App inventory (`salamat_patientApp` @ `d9e3f69`)

| Dimension | Count / fact |
|---|---|
| Named routes | **86** in `src/navigation/routes.ts` |
| Navigator files | **12** (Root, Auth, BottomTabs, Today, Treatment, Progress, Content, Support, CareNetwork, Account + `rootPhase`) |
| Screen files | **75** (`*Screen.tsx`, excluding tests) |
| Login model | **phone + OTP only** (`step: "phone" \| "otp"`); no email/password UI |
| Dev affordance | dev-login button rendered only under `__DEV__`, pinned by a test |
| API base | `EXPO_PUBLIC_API_BASE_URL` (dev fallbacks: Android emulator `169.254.0.21:3000`, else `localhost:3000`) |
| Tests | **88 suites / 884 tests pass**; `tsc --noEmit` clean; ESLint **0 errors** / 120 warnings |
| Contract vs backend | **0 unserved calls** after RV-14 removed `POST /auth/forgot-password` |

Route families: `Root.*` (Loading, Intro, Auth, Pin, Account, CareNetwork, Progress,
Content, Main), `Tabs.*` (Today, Treatment, Progress/Support, Profile), `Auth.*` (Login,
Register, ForgotPassword), `Today.*` (Home, Calendar, ReminderDetail, Measurement/Activity/
Symptom entry, Messages), `Treatment.*` (11-step creation wizard: select medication →
recipient → unit → condition → measurement/activity/symptom configuration),
`Reminder.*` (Pattern, Details, Review, Frequency, Advanced, MedicationDetails, Inventory,
MedicationReview), `Progress.*` (Home, Customize, ExportPdf, OnlineView, GrantedView),
`Content.*` (ForYou, Article, Saved, Journeys, Journey), `Support.*` (Home, Tickets,
TicketDetail, CreateTicket), `Account.*` (Onboarding, ConnectOptional, Create/EditPatient,
Create/EditCaregiver, Home, Details, Settings), `Settings.Hub`.

## 9. Cross-repo contract posture

| Client | Base URL source | Prefix used | Matches backend? |
|---|---|---|---|
| Panel | `REACT_APP_API_URL` | none | **yes** |
| Patient App | `EXPO_PUBLIC_API_BASE_URL` | none | **yes** |
| Backend | — | **root** (Swagger only at `/api/docs`) | — |

Full per-endpoint matrices: `RELEASE-API-CONTRACT-MATRIX.md` and `RELEASE-ROUTE-MATRIX.md`.
