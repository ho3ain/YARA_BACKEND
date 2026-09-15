# RELEASE ROUTE MATRIX (Stage 1)

Route and navigation inventories for both clients, with the authorization truth that
actually governs each surface.

**Governing principle applied throughout (and enforced by the platform):** server-side
authorization is the standard. A client route guard, a hidden menu item or a disabled
button is **UX**, never authorization. Every "who may use this" statement below is
therefore backed by an **API-level** observation (401/403 from the live backend), not by
what the client renders.

---

## 1. Operations Panel — 42 absolute route paths

Source: `src/router/index.jsx` @ `3fff3b0`. Page components live under `src/pages/`.

### 1.1 Public / unauthenticated

| Route | Page | Notes |
|---|---|---|
| `/login` | `Login/LoginPage.jsx` | `POST /auth/login` (email + password) — verified live, 200 for all six roles |
| `/register` | `Register/RegisterPage.jsx` | `POST /auth/register/*` |
| `/403` | `Errors/ForbiddenPage.jsx` | rendered when the API refuses |
| `*` | `Errors/NotFoundPage.jsx` | catch-all |
| `/help` | `Help/HelpPage.jsx` | real resources only (ops-123) |
| `/` | `HomeRedirect` | role-aware redirect into the workspace |

### 1.2 Admin family — `/admin/*`

| Route | Domain (backend tag) |
|---|---|
| `/admin` | admin overview (`admin-overview`, `admin-analytics`) |
| `/admin/users` · `/admin/users/:userId` | `admin-users` (6 ops) |
| `/admin/organizations` | `admin-organizations` (6 ops) |
| `/admin/verifications` | `admin-verification` (3 ops) |
| `/admin/content` · `/new` · `/articles/:id` · `/campaigns` · `/journeys` · `/segments` · `/taxonomy` | `content-admin` (43 ops) |
| `/admin/analytics` | `admin-analytics` |
| `/admin/audit` | `audit` (2 ops) |
| `/admin/notifications` | `notifications-admin` (2 ops) |
| `/admin/support` | `support` (19 ops) |

**Authorization truth (live):** `GET /admin/users/` and `GET /admin/organizations/`
return **403** for `patient`, `support`, `doctor`, `pharmacist` and `caregiver` tokens,
and **401** with no token or a token signed with the wrong secret. `POST
/admin/organizations/` → 403 for a doctor. `GET /admin/notifications/channel-status` →
403 for a patient. **Platform-admin model is by design:** an `admin` may read *any*
organization's roster; admin permissions carry no org scope (verified and recorded as an
explicit design decision, not a leak).

### 1.3 Doctor family — `/doctor/*`

| Route | Domain |
|---|---|
| `/doctor` | workspace root |
| `/doctor/patients` · `/doctor/patients/:id` | `doctor` (2 ops), `patient-profile` (11), `health` (5) |
| `/doctor/messages` · `/doctor/messages/:conversationId` | chat/conversation surface |
| `/doctor/profile` | `doctor-profile` (4 ops) |

**Authorization truth (live):** `GET /doctor/patients/` → **403** for `patient` and
`support` tokens, **401** unauthenticated. Sensitive health views demand an audited
`access_reason`; an invalid reason is refused even for an own-org record, and a patient
cannot reach another patient's health view even *with* a reason.

*Historical defect on this family, fixed upstream before this audit:* doctor routes
crashed on an unknown permission prop (`19c6b9a`).

### 1.4 Pharmacy family — `/pharmacy/*`

| Route | Domain |
|---|---|
| `/pharmacy` · `dashboard` (relative child) | pharmacy dashboard |
| `/pharmacy/customers` · `/pharmacy/customers/:patientId` | `pharmacy` (12 ops) |
| `/pharmacy/prescriptions` · `/:id` · `/create` | `pharmacy-prescription` (6), `prescription` (10) |
| `/pharmacy/refill-requests` | refill queue |
| `/pharmacy/staff` | `pharmacy` staff roster/invites |
| `/pharmacy/pharmacy-profile` · `/pharmacy/user-profile` | `pharmacist-profile` (4 ops) |

**Authorization truth (live):** `GET /pharmacist/refills` → **403** for `patient` and
`support`, **401** unauthenticated.

**Honest unavailability on this family:** `Pharmacy dashboard stats`, `Pharmacy analytics`
and `Pharmacy stock update` (via the medication controller) throw
`NotImplementedException` → **501** with an explicit message. The panel does not render
invented numbers for them, and the dashboard page carries no hard-coded metrics.

### 1.5 Support family — `/support/*`

| Route | Domain |
|---|---|
| `/support` | support workspace |
| `/support/tickets` · `/support/tickets/:ticketId` | `support` (19 ops) |
| `/support/faq` | content/FAQ surface |

**Authorization truth (live):** `GET /support/tickets/` → **401** unauthenticated,
**403** for a pharmacist. A support principal of ORG_A is refused ORG_B's tickets,
messages and customer context; the reverse direction is refused too; own-org positive
controls pass. A patient's ticket list contains **only** their own tickets (the
dual-audience route is scoped server-side), and a patient with no tickets sees an empty
list rather than the staff queue. Customer message lists **never** contain `INTERNAL`
notes, while the agent list does (4 `PRIV` checks, PASS).

---

## 2. Patient App — 86 named routes

Source: `src/navigation/routes.ts` @ `d9e3f69`; 12 navigator files; 75 screen files.

### 2.1 Root phase machine (`RootNavigator` + `rootPhase.ts`)

| Route | Purpose |
|---|---|
| `Root.Loading` | session/bootstrap resolution |
| `Root.Intro` | first-run introduction |
| `Root.Auth` | auth stack (below) |
| `Root.Pin` | app-lock (PIN/biometric) |
| `Root.Main` | authenticated tabs |
| `Root.Account` · `Root.CareNetwork` · `Root.Progress` · `Root.Content` | feature stacks reachable from tabs |

### 2.2 Auth stack

| Route | Screen | Backend calls | Authorization truth |
|---|---|---|---|
| `Auth.Login` | `LoginScreen` (steps `phone` → `otp`) | `POST /auth/phone/request-otp`, `POST /auth/phone/verify-otp` | request-otp → **200**; the code is bcrypt-hashed server-side and **never** returned or logged. With no SMS provider configured the response states plainly that it was not delivered |
| `Auth.Register` | `RegisterScreen` | `POST /auth/register/patient` (invitation-code gated) | — |
| `Auth.ForgotPassword` | `ForgotPasswordScreen` | **none** (post-fix) | Before RV-14 this screen called `POST /auth/forgot-password`, which the backend does not serve (404). It now states that email recovery is unavailable in this version and routes to `Auth.Login` |

Dev-only: a dev-login button is rendered **only** under `__DEV__` and hits
`POST /auth/dev-login`, which the backend refuses with **404 `DEV_LOGIN_DISABLED`** unless
`NODE_ENV != production` **and** `AUTH_DEV_BYPASS=true`. A test pins the button's absence
when `__DEV__` is false; a security-matrix check pins the backend refusal.

### 2.3 Tabs

| Route | Family | Backend domains |
|---|---|---|
| `Tabs.Today` | `Today.Home`, `Today.Calendar`, `Today.ReminderDetail`, `Today.MeasurementEntry`, `Today.ActivityEntry`, `Today.SymptomEntry`, `Today.Messages` | `reminder-core` (14), `measurement` (8), `activity` (5), `symptom-logs` (3), `medication` (26) |
| `Tabs.Treatment` | `Treatment.Home`, `Treatment.Settings`, `Treatment.ItemDetail` + an 8-step creation wizard (`SelectMedication` → `MedicationRecipient` → `AddCareRecipient` → `SelectMedicationUnit` → `MedicationCondition` → `SelectMeasurement`/`MeasurementConfiguration`/`MeasurementRecipient` → `SelectActivity`/`ActivityRecipient` → `SelectSymptom`/`SymptomRecipient`) | `medication`, `reminder-core`, `caregiver-profile` (5) |
| `Tabs.Support`/`Tabs.Progress` | `Progress.Home`, `Progress.Customize`, `Progress.ExportPdf`, `Progress.OnlineView`, `Progress.GrantedView` | `progress` (13), `measurement-analytics`, `activity-analytics`, `symptom-analytics` |
| `Tabs.Profile` | `Account.*`, `Settings.Hub` | `account` (22), `patient-profile` (11), `devices` (1) |
| — | `Support.Home`, `Support.Tickets`, `Support.TicketDetail`, `Support.CreateTicket` | `support` (19) |
| — | `Content.ForYou`, `Content.Article`, `Content.Saved`, `Content.Journeys`, `Content.Journey` | `content` (40) |
| — | `Reminder.Pattern`, `Details`, `Review`, `Frequency`, `Advanced`, `MedicationDetails`, `Inventory`, `MedicationReview` | `reminder-core`, `reminder-core-admin`, `medication-adherence` (5) |
| — | `CareNetwork` stack: `ConnectionCodeScreen` etc. | `Connection` (4), `ConnectionRequest` (7) |

### 2.4 App-side authorization observations (live, API level)

| Probe | Result |
|---|---|
| `GET /auth/me` without a token | **401** |
| `GET /content/articles` without a token | **401** |
| `GET /medication/my/` with a patient token | served; with a wrong-secret token → **401** |
| patient → `GET /admin/users/`, `/pharmacist/refills`, `/doctor/patients/` | **403** |
| patient → `POST /content/admin/articles` | **403** |
| patient A2 → prescription / notification / medication record of patient A1 | **404/403** (IDOR refused, 14 checks PASS) |
| patient → a support ticket they did not open | **404**; random uuid → **404** |
| app-lock state without a valid token | not readable (**401**) |

### 2.5 Navigation surfaces that are deliberately NOT fakes

Recorded here because a route matrix is usually where invented destinations hide:

* `ContentSlotCard` renders no commerce flow on top of a medication catalogue.
* `ConnectionCodeScreen` no longer shows a «کد کپی شد» toast (there is no clipboard call).
* `ConsentSettingsScreen` does not present a toggle that cannot turn anything off.
* `CreateTicketScreen` never invents category ids or a fake default; categories are
  staff-gated and the screen says so when unavailable.
* `TodayScreen` hides actions for past days (read-only history, no fake controls).
* `proStore` / `pro/types` invent no billing URL and no fake "Pro active" response.
* Skeletons (`ProfileSkeleton`, `ContentCardSkeleton`, `ContentCoverImage`) use real
  measurements and no lorem/placeholder content.

---

## 3. Coverage gaps in this matrix (declared, not hidden)

1. **No per-route permission metadata was extracted from the panel router** — `router/index.jsx`
   carries no `permission:` props at this HEAD, so the "who may use this" column above is
   established **API-side** (which is the standard that matters) rather than from client
   config.
2. **Panel page → endpoint call mapping is reported at registry level**, not per page:
   all 114 `{method, path}` declarations in `src/api/endpoints.js` were matched against
   the live document (see `RELEASE-API-CONTRACT-MATRIX.md`). Per-page call traces were not
   produced because the router resolves pages through a lazy-import config, and inferring
   a page→call map without executing the panel would have been guesswork.
3. **No browser or device automation** was run against either client in this environment;
   route reachability is evidenced by the route registries, the passing component/unit
   suites and the production build, not by clicks.
