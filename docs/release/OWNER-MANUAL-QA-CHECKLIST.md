# OWNER MANUAL QA CHECKLIST (Stage 4)

This is the checklist the platform is being handed over with. It exists because automated
verification — 1 186 backend tests, 296 panel tests, 884 app tests, 246 live HTTP checks —
cannot click a UI, cannot judge whether a Persian label reads correctly, and cannot decide
whether a flow *feels* finished. Everything below is either unverified by automation or
needs a human judgement.

**Read `TEMP-QA-ACCESS.md` first.** It contains the one hard constraint that shapes this
checklist: no SMS provider is configured, so patient-app login needs a decision from you
(§0.3).

---

## 0. Before you start

### 0.1 Environment

| Item | Value |
|---|---|
| Backend | running from source build, port **3000**, **no `/api` prefix** (Swagger UI at `/api/docs`) |
| Databases | PostgreSQL 17: `salamat_application` (live), `salamat_acceptance` |
| QA run id | **`rvmu36g4cu`** |
| QA data expires | **2026-09-22T21:21:48Z** (7 days after seeding) — re-seed after that |
| Accounts | 10, across **two** organizations (ORG_A / ORG_B) — see `TEST-ACCOUNTS-AND-DATA.md` |
| Password | one shared password per run, in `qa/out/qa-credentials.json` (mode `0600`, **gitignored**). Never commit or paste it anywhere |

### 0.2 How to record a result

Every test below has the same fields. Fill them in as you go — an unfilled row is not a
pass:

* **Result:** `PASS` / `FAIL` / `BLOCKED` (could not run) / `N/A` (with reason)
* **Evidence:** what you actually saw — the message on screen, the row that appeared, the
  HTTP status in devtools. "It worked" is not evidence.
* **If FAIL:** the exact action that reproduces it, plus the backend request id if the panel
  shows one (the diagnostics layer carries it into incidents).

Rules that were applied to the automated work and apply here too: **never mark PASS without
evidence**, and a negative case that is skipped leaves the test **incomplete**, not passed.

### 0.3 The patient-app login decision (blocking for section F)

The app signs users in with **phone + one-time code only**. The backend generates the code,
stores it **bcrypt-hashed** (so nobody can read it out of the database) and — with no SMS
provider configured — explicitly reports that it was **not delivered**. Choose one:

| Option | What to do | What it lets you test |
|---|---|---|
| **A (recommended, real)** | Configure a real SMS provider (Kavenegar credentials) in the backend environment and restart | Everything, end to end, including real OTP delivery — the honest production path |
| **B (dev build only)** | In a **non-production** environment set `AUTH_DEV_BYPASS=true` **and** `AUTH_DEV_USER_PHONE=+989151388422` (that is `qa.patient.a1`), then run a **dev** build of the app and use the dev-login button | The whole authenticated app as the seeded QA patient, with real seeded data. Mechanism verified in source: `AuthService.devLogin()` looks the user up **by phone number** and only creates one if absent, so you land on the seeded account, not a stranger. **Not executed during this verification** — the flag was left unset on purpose |
| **C** | Skip section F | Panel and API sections only |

Whichever you choose, **do not** leave `AUTH_DEV_BYPASS=true` set anywhere reachable. The
backend refuses the door when `NODE_ENV=production`, and it is refused today (404
`DEV_LOGIN_DISABLED`), but this is a convenience door, not a feature.

### 0.4 Data you must CREATE first (seed gaps)

Three surfaces were deliberately seeded empty so that creating data is itself part of the
test: **pharmacy refill requests**, **care-network connections**, **content articles**.
Tests `DATA-001…003` walk through creating them; several later tests depend on them.

---

## A. Authentication and session (AUTH)

| ID | Account | Route / surface | Exact actions | Expected | Negative case (must also be run) |
|---|---|---|---|---|---|
| **AUTH-001** | `qa.admin.a` | panel `/login` | Enter the QA email + the run password, submit | You land in the admin workspace; the topbar shows the **real** unread-notification badge (a number that matches `/notifications`) | Enter a wrong password → refused, **no** session, the message does not reveal whether the email exists |
| **AUTH-002** | each of the 10 accounts | panel `/login` | Log in once per account, note the workspace you land in | Each role lands in its own workspace: admin → `/admin`, support → `/support`, pharmacist → `/pharmacy`, doctor → `/doctor`, patient/caregiver → refused or app-only (record what you see) | A patient or caregiver must **not** reach `/admin` by logging in |
| **AUTH-003** | `qa.patient.a1` | direct URL | After logging in as a patient, type `/admin/users` into the address bar | Refused — `/403` or a redirect. **Client-side hiding is not the control**: confirm the API also refuses (devtools → 403) | If the page renders any user rows, that is a **P0** — stop and report |
| **AUTH-004** | `qa.support.a` | direct URL | Try `/admin/organizations`, `/pharmacy/refills`, `/doctor/patients` | All refused (403 page); devtools shows 403 from the API | — |
| **AUTH-005** | any | panel, logged in | Leave the tab idle **> 15 minutes** (access-token lifetime), then click anything | The panel refreshes the session or sends you to `/login` — it must **not** silently show stale data or spin forever | Confirm no partial data is rendered from a failed refresh |
| **AUTH-006** | `qa.admin.a` | panel topbar → logout | Log out, then press Back | `/login`; going back does not restore the workspace or its cached data | — |
| **AUTH-007** | `qa.patient.a1` | app (option A or B) | Complete login | Session established, `Root.Main` tabs appear | With option A: an **incorrect** OTP → a clear error and the code step stays usable; 5 wrong PIN attempts later → the app-lock cooldown appears (see APP-010) |
| **AUTH-008** | `qa.patient.a1` | app *Login → «ورود بدون رمز عبور»* | Open the screen, read it, tap the primary button | It says plainly that **email recovery is not available in this version**, offers no email field, and routes you to the OTP login | It must **not** say «لینک بازیابی ارسال شد» anywhere, and must not appear to send anything (RV-14 regression) |
| **AUTH-009** | `qa.patient.a1` | app *Register* | Try to self-register without an invitation code | Refused with a clear message; no account is created | Confirm the refusal is from the server, not just a disabled button |
| **AUTH-010** | none | `POST /auth/dev-login` (Swagger `/api/docs` or curl) | Call it against this environment | **404** with `DEV_LOGIN_DISABLED` in the message, and **no** token in the body | If you enabled option B, re-run this after unsetting the flag: it must return to 404 |

## B. Admin surface (ADMIN)

| ID | Account | Route | Exact actions | Expected | Negative case |
|---|---|---|---|---|---|
| **ADMIN-001** | `qa.admin.a` | `/admin/users` | Open the list, note total count, paginate, search for `qa.patient.a1` | 10 QA users exist; pagination works; search finds the patient; each row shows role + organization | Search for a nonsense string → empty state, not an error and **not** the full list |
| **ADMIN-002** | `qa.admin.a` | `/admin/users/:userId` | Open `qa.patient.a1`, then open `qa.patient.b1` (ORG_B) | Both open. This is the **platform-admin model by design**: an admin is not org-scoped (RR-14). Verify the record shown is the one you asked for (email matches) | Confirm a **support** or **doctor** account cannot open the same URLs (AUTH-004) |
| **ADMIN-003** | `qa.admin.a` | `/admin/organizations` | List organizations; confirm two exist (ORG_A, ORG_B) | Both listed with their member counts | — |
| **ADMIN-004** | `qa.admin.a` | `/admin/verifications` | Open the verification queue | It renders the real queue state; if empty, the empty state says so | It must **not** show invented pending items |
| **ADMIN-005** | `qa.admin.a` | `/admin/audit` | Open the audit log, filter by your own user | Your own logins and reads from this QA session appear, with timestamps | Look for the **dev-login** attempt from AUTH-010: record whether it is distinguishable (known gap RR-08) |
| **ADMIN-006** | `qa.admin.a` | `/admin/analytics` | Load the page; then block the API (devtools → offline) and reload | With the API up: real numbers. With the API down: an error state — it must **never draw a fake zero** | This is a documented panel promise; verify it |
| **ADMIN-007** | `qa.admin.a` | `/admin/notifications` | Open channel status | It reports the **real** provider state: with no SMTP/SMS/push configured it must show unconfigured/failed, **not** "delivered" | If any channel claims success, that is a **P1 truthfulness defect** — stop and report |
| **ADMIN-008** | `qa.admin.a` | `/admin/support` | Open the support workspace | ORG_A + ORG_B tickets are visible to admin (by design); statuses/priorities match the seeded tickets | — |
| **ADMIN-009** | `qa.admin.a` | `/admin/content` | List articles (empty until DATA-003), then open *New* | Empty state is honest; the editor opens | — |
| **ADMIN-010** | `qa.admin.a` | `/help` | Open Help | Only real resources are listed (ops-123 promise) | Any dead link is a FAIL |

## C. Support surface (SUP)

| ID | Account | Route | Exact actions | Expected | Negative case |
|---|---|---|---|---|---|
| **SUP-001** | `qa.support.a` | `/support/tickets` | Open the inbox | Seeded ORG_A tickets appear, including `ticket_a` (subject mentions the QA run) with status/priority | No ORG_B ticket may appear (SUP-006) |
| **SUP-002** | `qa.support.a` | `/support/tickets/:ticketId` (`ticket_a`) | Open the ticket, read the message thread | You see the customer's messages **and the INTERNAL note** (that is correct for an agent) | Compare with ISO-002: the customer must **not** see that note |
| **SUP-003** | `qa.support.a` | ticket detail → reply | Send a customer-visible reply; then send an INTERNAL note | Both persist; the reply is visible to the customer (verify as `qa.patient.a1` in ISO-001), the internal note is not | Send an empty reply → refused with a clear message |
| **SUP-004** | `qa.support.a` | ticket detail → status | Move the ticket through a legal status transition | Accepted, and the change appears in the audit log | Attempt an illegal transition (e.g. resolve → new, if the UI allows it) → refused. If the UI offers no illegal option, record that as the control |
| **SUP-005** | `qa.support.a` | customer context panel | Open it for `ticket_a` | It loads (the API requires `access_reason=ticket_id`, which the panel sends). Medication/adherence data for the customer appears — and for a customer with **no** medication it must show an empty state, **not a 500** (RV-07 regression) | — |
| **SUP-006** | `qa.support.a` | direct URL to `ticket_b` (ORG_B) | Paste the ORG_B ticket URL | Refused: 403/404 page. Devtools must show 403/404 from the API | If ORG_B content renders, that is a **P0 cross-organization leak** — stop and report |
| **SUP-007** | `qa.support.b` | `/support/tickets` | Log in as ORG_B support | Only ORG_B tickets (`ticket_b`) | ORG_A tickets must be absent |
| **SUP-008** | `qa.pharmacist.a` | `/support/tickets` (direct URL) | Try the support inbox as a pharmacist | You get **no staff inbox**. The API returns 200 with an **empty** list (dual-audience route: the staff branch requires `support.ticket.read`) — the UI should show an empty state, not an error | Record which of the two you see; an empty state is acceptable, a rendered ORG_A queue is a **P0** |

## D. Pharmacy surface (PHARM)

| ID | Account | Route | Exact actions | Expected | Negative case |
|---|---|---|---|---|---|
| **PHARM-001** | `qa.pharmacist.a` | `/pharmacy/refill-requests` | Open the refill queue | **Empty** until DATA-001 creates one — the empty state must say so honestly | It must not show invented requests |
| **PHARM-002** | `qa.pharmacist.a` | `/pharmacy/prescriptions` → *create* | Create a prescription for `qa.patient.a1` | Saved; it appears in the list and in the patient's own view (ISO-003) | Submit with a required field missing → field-level error naming the field |
| **PHARM-003** | `qa.pharmacist.a` | `/pharmacy/prescriptions/:id` | Open the prescription you created, then try `prescription_a2` (belongs to `qa.patient.a2`) | Your own org's prescriptions open. Access to another patient's prescription follows the org/relationship rules — record exactly what happens | — |
| **PHARM-004** | `qa.pharmacist.a` | `/pharmacy/customers/:patientId` | Open `qa.patient.a1` | Customer view loads | Try `qa.patient.b1` (ORG_B) → refused |
| **PHARM-005** | `qa.pharmacist.a` | `/pharmacy/staff` | Open the staff roster; try inviting a member | Roster shows ORG_A pharmacy staff; the invite flow either works or states what is missing | Invite with an invalid email → refused |
| **PHARM-006** | `qa.pharmacist.a` | pharmacy **dashboard** and **analytics** | Open both | They must show the **501 "not implemented in this release"** state, not invented numbers. The backend throws `NotImplementedException` for dashboard stats and analytics | If any metric renders a number, trace where it came from — a hard-coded metric is a **P1 truthfulness defect** |

## E. Doctor surface (DOC)

| ID | Account | Route | Exact actions | Expected | Negative case |
|---|---|---|---|---|---|
| **DOC-001** | `qa.doctor.a` | `/doctor/patients` | Open the patient list | Only patients with a real relationship to this doctor. If the seed created none, the empty state must say so | It must not list every patient in the organization |
| **DOC-002** | `qa.doctor.a` | `/doctor/patients/:id` | Open a patient (if any) | Health views load **with an audited access reason**; the reason you pick is recorded in the audit log | Attempt to open `qa.patient.b1` (ORG_B) → refused |
| **DOC-003** | `qa.doctor.a` | `/doctor/messages` | Open the conversations list, then a thread | Real conversations only; sending a message persists and appears in the patient's app messages (APP-006) | Send an empty message → refused |
| **DOC-004** | `qa.doctor.a` | `/doctor/profile` | Open and edit your profile | Saves; a mismatch or missing integration is stated explicitly rather than rendered as a fake value | — |
| **DOC-005** | `qa.doctor.a` | `/admin/users` (direct URL) | Try the admin surface | Refused (403) | — |

## F. Patient app (APP) — requires §0.3 option A or B

| ID | Account | Screen | Exact actions | Expected | Negative case |
|---|---|---|---|---|---|
| **APP-001** | `qa.patient.a1` | Login | Complete login (OTP or dev-login) | Tabs appear: Today / Treatment / Progress / Profile | — |
| **APP-002** | `qa.patient.a1` | Today | Read the day view | Real reminders/entries for today; **past days are read-only** with no action buttons | Tap a past day → no editable controls (PD-05 rule) |
| **APP-003** | `qa.patient.a1` | Today → measurement entry | Add a measurement | Saved; it appears in Progress | Enter an impossible value → clear field error |
| **APP-004** | `qa.patient.a1` | Treatment → create medication reminder | Walk the whole wizard (select medication → recipient → unit → condition → pattern → details → review) | Each step advances; the review shows exactly what you entered; saving creates the reminder | Abandon mid-wizard and return → no half-created reminder; the time adapter must not push a hard-coded `08:00` for every row (a repaired defect) |
| **APP-005** | `qa.patient.a1` | Support → create ticket | Create a ticket with a real subject + message | Created, and it appears in the support inbox for `qa.support.a` (SUP-001) — **this is the write-really-writes check** | Create with no category available → the screen says categories are unavailable rather than inventing one; create twice quickly → no duplicate (idempotency) |
| **APP-006** | `qa.patient.a1` | Support → ticket detail | Read the thread after SUP-003 | You see the agent's **customer-visible** reply. You must **NOT** see the INTERNAL note | If an internal note is visible, that is a **P0 privacy breach** — stop and report |
| **APP-007** | `qa.patient.a1` | Messages (Today) | Open messages | Real conversations only | — |
| **APP-008** | `qa.patient.a1` | Content → For You | Open content | **Empty until DATA-003** creates articles. Skeletons must carry no lorem/placeholder text and no fake cover illustration | Pull to refresh on an empty state → still an honest empty state |
| **APP-009** | `qa.patient.a1` | Care network → connection code | Open the connection screen | The pending-request status polls real server state; there is **no fake progress** and **no «کد کپی شد» toast** (no clipboard call exists) | Run DATA-002 first if you want a real connection to approve |
| **APP-010** | `qa.patient.a1` | App lock (PIN) | Set a PIN, lock the app, enter 5 wrong PINs | 5th failure locks the account with a visible cooldown; the next failure makes the cooldown **longer**; killing and reopening the app does **not** reset it; the correct PIN clears it | This mirrors the 6 automated `LOCK` checks — verify it feels right on a device |
| **APP-011** | `qa.patient.a1` | Profile → settings hub | Review account/device reflection | Truthful device/account state; a toggle that cannot actually turn something off must not be presented | Any control that does nothing when tapped is a FAIL |
| **APP-012** | `qa.patient.a2` | Login | Log in as the second patient | You see **only** `qa.patient.a2` data — none of `qa.patient.a1`'s prescriptions, notifications, tickets or medications | This is the on-device version of the 14 IDOR checks |

## G. Isolation and privacy (ISO) — the checks that matter most

| ID | Accounts | Exact actions | Expected |
|---|---|---|---|
| **ISO-001** | `qa.support.a` + `qa.patient.a1` | As support, post a customer-visible reply **and** an INTERNAL note on `ticket_a`. Then log in as the patient (app or API) and read the same ticket | The patient sees the reply, **not** the note |
| **ISO-002** | `qa.patient.a2` | Try to read `ticket_a` (opened by `qa.patient.a1`) | Refused (404/403) |
| **ISO-003** | `qa.patient.a2` | Try to read `prescription_a1` and `notification_a1` | Refused. Marking somebody else's notification read must also be refused |
| **ISO-004** | `qa.support.b` | Try `ticket_a`, its messages and its customer context | All refused (cross-organization) |
| **ISO-005** | `qa.doctor.a` | Try to open a health view for a patient with **no** relationship, and try one **without** supplying an access reason | Refused both ways; with a valid reason on a related patient, the access is recorded in the audit log |
| **ISO-006** | `qa.admin.a` | Open the audit log and confirm the accesses from ISO-005 and ADMIN-005 are recorded | Every sensitive read you performed is traceable to your account with a timestamp |

## H. Truthfulness spot-checks (TRUTH) — verify the platform does not lie to you

| ID | Surface | Action | Expected |
|---|---|---|---|
| **TRUTH-001** | OTP | Request a code for `qa.patient.a1`'s phone with no SMS provider configured | The response/UI states the code was **not delivered** because no provider is configured. It must **not** claim it was sent |
| **TRUTH-002** | Admin → notifications | Read channel status | Unconfigured channels report unconfigured/failed. Nothing claims "delivered" |
| **TRUTH-003** | Pharmacy dashboard/analytics | Open both | "Not implemented in this release" (501), no invented numbers |
| **TRUTH-004** | Content (empty surfaces) | Open panel `/admin/content` and app Content before DATA-003 | Honest empty states; no seeded-looking demo articles, no lorem text, no placeholder covers |
| **TRUTH-005** | Forgot password (app) | Open the screen | Says email recovery is unavailable in this version and routes to OTP login. No success message, no email field |
| **TRUTH-006** | Error states | Turn the backend off (or block the API in devtools) and use both clients | Clear failure states with the stable error code/message; **no** screen silently shows zeros or stale data as if it were fresh |

## I. Creating the unseeded data (DATA)

| ID | Account | Action | Expected | Why it is here |
|---|---|---|---|---|
| **DATA-001** | `qa.pharmacist.a` (+ `qa.patient.a1`) | Create a refill request for one of the patient's medications, then open `/pharmacy/refill-requests` | The request appears in the pharmacy queue with the patient's identity; while it is **in progress**, the patient must **stop** receiving "running low" reminders (RV-13 regression — wait for or trigger the scheduler) | The seed left `refill_requests` empty |
| **DATA-002** | `qa.patient.a1` + `qa.caregiver.a` | Create a care-network connection request between the patient and the caregiver, then approve it as the caregiver | The request shows a real pending state; after approval both sides see each other; the caregiver's access is scoped to what the patient granted | The seed left `connections` empty |
| **DATA-003** | `qa.admin.a` | Create one content article, publish it, then open the app's Content → For You as `qa.patient.a1` | The article appears in the app; the author recorded is **you** (the publishing user), not a fabricated one | The seed left `content_articles` empty |

---

## Sign-off

| Section | Tests | Passed | Failed | Blocked | Notes |
|---|---|---|---|---|---|
| A. Authentication | 10 | | | | |
| B. Admin | 10 | | | | |
| C. Support | 8 | | | | |
| D. Pharmacy | 6 | | | | |
| E. Doctor | 5 | | | | |
| F. Patient app | 12 | | | | requires §0.3 option A or B |
| G. Isolation/privacy | 6 | | | | |
| H. Truthfulness | 6 | | | | |
| I. Data creation | 3 | | | | |
| **Total** | **66** | | | | |

**Stop-and-report triggers** (any one of these is a release blocker, not a note):
ORG_B data visible to an ORG_A principal · an INTERNAL note visible to a customer · any
surface claiming a delivery/success that did not happen · any invented metric or demo
article · any cross-patient record readable by another patient.

When you are done, hand back this file with the Result/Evidence columns filled in. Failures
go into `RELEASE-BUG-LEDGER.md` with the same discipline used for the automated findings:
repro → root cause → fix → regression test → verify.



----

# چک‌لیست تست دستی مالک — YARA

این چک‌لیست برای تست دستی کل پلتفرم YARA تهیه شده است.

دلیل وجود آن این است که تست‌های خودکار — شامل ۱۱۸۶ تست Backend، تعداد ۲۹۶ تست Panel، تعداد ۸۸۴ تست App و ۲۴۶ بررسی زنده HTTP — نمی‌توانند روی رابط کاربری کلیک کنند، نمی‌توانند تشخیص دهند که متن فارسی درست و طبیعی نمایش داده می‌شود یا نه، و نمی‌توانند قضاوت کنند که آیا یک Flow واقعاً کامل و نهایی به نظر می‌رسد یا خیر.

موارد زیر یا توسط اتوماسیون بررسی نشده‌اند، یا نیازمند قضاوت انسانی هستند.

---

# 0. قبل از شروع

## 0.1 محیط تست

| مورد | مقدار |
|---|---|
| Backend | اجرای Source Build روی پورت `3000`، بدون `/api` prefix؛ Swagger UI در `/api/docs` |
| Databaseها | PostgreSQL 17: `salamat_application` و `salamat_acceptance` |
| QA Run ID | `rvmu36g4cu` |
| انقضای داده‌های QA | `2026-09-22T21:21:48Z`؛ پس از آن باید دوباره Seed شود |
| Accounts | تعداد ۱۰ حساب در دو Organization یعنی ORG_A و ORG_B |
| Password | یک Password مشترک برای هر Run در `qa/out/qa-credentials.json`؛ این فایل Gitignored است و Password نباید Commit یا Paste شود |

---

## 0.2 نحوه ثبت نتیجه

برای هر تست باید نتیجه واقعی ثبت شود.

### Result

- `PASS`
- `FAIL`
- `BLOCKED`
- `N/A` همراه با دلیل

### Evidence

دقیقاً چیزی که مشاهده کرده‌اید؛ مثلاً:

- متن پیام
- رکوردی که ظاهر شده
- HTTP Status در DevTools
- Request ID
- Response
- رفتار UI

عبارت «کار کرد» Evidence محسوب نمی‌شود.

اگر تست Fail شد، باید موارد زیر ثبت شوند:

- Action دقیق بازتولید مشکل
- نتیجه مورد انتظار
- نتیجه واقعی
- Request ID در صورت وجود

**هیچ تستی بدون Evidence نباید PASS شود.**

همچنین اگر یک تست منفی اجرا نشود، آن تست ناقص است و PASS محسوب نمی‌شود.

---

# 0.3 تصمیم مربوط به Login در Patient App

Patient App با:

**شماره تلفن + کد یک‌بارمصرف**

وارد می‌شود.

Backend کد را تولید می‌کند و نسخه Hash شده آن را با bcrypt ذخیره می‌کند.

در حال حاضر SMS Provider تنظیم نشده و سیستم به‌صورت صادقانه اعلام می‌کند که کد ارسال نشده است.

سه گزینه وجود دارد:

## گزینه A — مسیر واقعی

یک SMS Provider واقعی مثل Kavenegar را با Credentials واقعی در محیط Backend تنظیم کنید و Backend را Restart کنید.

با این روش می‌توان کل Login را End-to-End و از طریق OTP واقعی تست کرد.

## گزینه B — فقط Dev Build

در محیط Non-Production:

```text
AUTH_DEV_BYPASS=true
AUTH_DEV_USER_PHONE=+989151388422