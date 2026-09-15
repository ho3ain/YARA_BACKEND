# RELEASE SECURITY REPORT (Stage 2C)

Security verification of the YARA platform, executed against the **live** stack (running
Nest instance, real PostgreSQL 17, real Redis 8.0.2, real JWTs, real bcrypt credentials).

* Harness: `qa/release-security-matrix.mjs`
* Artifact: `qa/out/security-matrix-full.json` (run `rvmu36g4cu`, base `http://127.0.0.1:3000`)
* **Result: 85 / 85 PASS · 0 FAIL**
* Companion functional matrix: 161/161 PASS (`RELEASE-QA-MATRIX.md`) — including the global
  invariants **no 5xx anywhere** and **`{code,message}` on every 4xx**.

No check reports PASS without an observed HTTP status; `expected` and `actual` are both
recorded per row, and the evidence field carries the observed body/status.

---

## 1. Coverage by category

| Category | Checks | What it proves |
|---|---|---|
| `AUTH` | **27** | unauthenticated, forged, tampered, malformed and wrong-scheme credentials are refused on every important surface; the dev bypass doors are shut; OTP cannot be answered with a fixed code |
| `RBAC` | **17** | an authenticated principal of the wrong role is refused; dual-audience routes are scoped server-side |
| `ORG` | **11** | cross-organization access is refused in both directions, with own-org positive controls |
| `IDOR` | **14** | object ids belonging to another user are not reachable (prescriptions, notifications, medication, tickets, health views) |
| `PRIV` | **4** | `INTERNAL` support notes never reach a customer, while agents do see them (control proving the note exists) |
| `IDEM` | **4** | idempotency semantics on writes, including the conflict case |
| `RATE` | **2** | per-route and global throttling actually fire |
| `LOCK` | **6** | server-side PIN lockout follows the account, escalates, and clears only on a verified unlock |

## 2. Authentication (`AUTH`, 27/27 PASS)

| Probe | Observed |
|---|---|
| Every seeded QA account authenticates through `POST /auth/login` at run time | 10/10 accounts, all HTTP 200, zero failures |
| No token → `GET /auth/me`, `/admin/users/`, `/admin/organizations/`, `/support/tickets/`, `/notifications/`, `/patient/prescriptions/my`, `/pharmacist/refills`, `/doctor/patients/`, `/medication/my/` | **401** on all nine |
| Token signed with a **wrong secret** → the same nine surfaces | **401** on all nine |
| Real admin token with a **corrupted signature** → `/admin/users/` | **401** |
| **Structurally invalid** token → `/auth/me` | **401** |
| **Valid token, wrong scheme** (not `Bearer`) → `/auth/me` | **401** |
| `POST /auth/dev-login` with `AUTH_DEV_BYPASS` unset | **404 `DEV_LOGIN_DISABLED`**, and no `access_token` in the body |
| The fixed dev OTP `123456` when **no challenge was ever issued** | refused |
| A **genuine** OTP challenge answered with the fixed dev code `123456` | refused |

Supporting source facts verified during the audit: OTP codes come from
`crypto.randomInt(0, 1_000_000)` (CSPRNG, zero-padded), are stored **bcrypt-hashed
(cost 10)**, are never logged and never returned in a response. Passwords are
`bcrypt(password + per-user salt, cost 12)`. Access tokens live **15 minutes**.

These three rows are the regression proof for defect **RV-01 (P1)**, which at baseline
honoured a fixed bypass code, generated OTPs with `Math.random()` and logged the OTP and
phone number (fix `f4481f6`).

## 3. Role-based access control (`RBAC`, 17/17 PASS)

| Principal | Surface | Observed |
|---|---|---|
| admin | `/auth/me`, `/admin/users/` | 200 (positive controls) |
| patient | `/admin/users/`, `/admin/organizations/`, `/pharmacist/refills`, `/doctor/patients/`, `POST /content/admin/articles`, `/admin/notifications/channel-status` | **403** |
| support | `/admin/users/`, `/pharmacist/refills` | **403** |
| doctor | `/admin/users/`, `/admin/organizations/` | **403** |
| pharmacist | `/admin/users/`, `/doctor/patients/` | **403** |
| caregiver | `/admin/users/` | **403** |
| patient | staff-only ticket **status transition** | **403** |
| patient | `GET /support/tickets/` | 200 but **only their own tickets** (server-derived scope); a patient with no tickets sees an **empty list, not the staff queue** |
| admin | any organization's roster | 200 — **platform-admin model, by design**: admin permissions carry no org scope |

The `support.*` permission vocabulary being unreachable by the `support` role (defect
**RV-06 / P1**, fix `606e88c`) is what makes the support rows above meaningful: before the
fix a support principal could never hold `support.ticket.read`, so the staff inbox was
empty for the very role that owns it.

## 4. Organization isolation (`ORG`, 11/11 PASS)

| Direction | Probe | Observed |
|---|---|---|
| A → B | support/pharmacist/doctor of ORG_A → ORG_B member roster | **403/404** |
| A → B | support of ORG_A → ORG_B ticket, its messages, its customer-context (with a valid `access_reason`) | **403/404** |
| B → A | support of ORG_B → ORG_A ticket | **403/404** (reverse direction) |
| A → A | support of ORG_A → own-org ticket, own ticket, own customer-context | **200** (positive controls) |
| reason | invalid `access_reason` on an **own-org** ticket | **refused** |
| reason | L2+ health view without an audited `access_reason` | **refused** |
| reason | health view **with** a reason | either served to platform admin or refused — **no 5xx, no silent leak** |

## 5. IDOR / broken object-level authorization (`IDOR`, 14/14 PASS)

| Probe | Observed |
|---|---|
| patient A2 → prescription owned by A1 | **404/403** |
| patient B1 (other org) → prescription owned by A1 | **404/403** |
| patient A2 → notification owned by A1 | **404/403** |
| patient B1 → notification owned by A1 | **404/403** |
| patient A2 **marks A1's notification read** | refused |
| patient A2 → medication record of A1 | refused |
| patient A1 → doctor overview of patient B1 (no relationship) | refused |
| patient → a support ticket they did not open | **404** |
| **random uuid** → support ticket | **404** |
| patient → admin health surface of **their own** user id | refused (staff-only surface) |
| patient → support `customer-context` (staff-only) | refused |
| positive control: A1 → own prescription | **200** |
| positive control: A1 → own notification | **200** |
| positive control: owner → own ticket | **200** |

**Auditor correction recorded (this is not a defect):** an early isolation probe expected
`403` when `qa.patient.a1` read *their own* ticket and reported FAIL on the observed `200`.
A DB query proved the ticket's `opened_by` **is** that patient's `user_id`, and the
response contains **no** internal note. Owner-reads-own-record is correct; the expectation
was wrong. The functional matrix now asserts the stronger property
(`SUP-DUAL-07`: the owner's list contains their seeded ticket by `conversation_id`).

## 6. Internal-note privacy (`PRIV`, 4/4 PASS)

The contract is: *a customer must never receive `INTERNAL` messages.* Proven four ways
against the same seeded ticket and note:

| Principal | Path | Observed | Contains the INTERNAL note? |
|---|---|---|---|
| `qa.patient.a1` (**owner** of the ticket) | ticket messages | **200** | **NO** ← the privacy property |
| `qa.support.a` (**same org**, agent) | ticket messages | **200** | **YES** ← control proving the note exists |
| `qa.patient.a2` (**different patient**) | ticket messages | **404** | n/a |
| `qa.support.b` (**different org**) | ticket messages | **404** | n/a |

The owner/agent contrast is the decisive evidence: the note is genuinely there, agents
genuinely see it, and the customer genuinely does not.

## 7. Idempotency and rate limiting (`IDEM` 4/4, `RATE` 2/2 PASS)

| Check | Observed |
|---|---|
| first ticket creation (with `Idempotency-Key`) | **accepted** |
| replay with the **same** key and body | **no second ticket** — same ticket id returned |
| same key, **different body** | **conflict** (`SUPPORT_IDEMPOTENCY_KEY_CONFLICT`) |
| creation **without** `Idempotency-Key` | **refused** (`SUPPORT_IDEMPOTENCY_KEY_REQUIRED`) |
| ticket creation beyond the documented **20/min** per-route limit | **throttled (429)** |
| repeated failed logins beyond the global budget | **429** |

## 8. Client-side lockout is server-enforced (`LOCK`, 6/6 PASS)

| Check | Observed |
|---|---|
| app-lock state readable **without** a valid token | **no** (401) |
| below the threshold | **no cooldown**, and the countdown is honest |
| **5th** wrong PIN | account **locked**, future cooldown, zero attempts left |
| next failure after the lock | cooldown **grows** (exponential backoff, not a fixed window) |
| a **new session** for the same account | still sees the lockout — **a re-install cannot reset it** |
| a **verified** unlock | counter reset, cooldown cleared |

Regression proof for defect **RV-11 (P2)**: `POST /account/app-lock/failure` used to return
HTTP 500 (`invalid input syntax for type integer: "NaN"`) for any account with no stored
`auth.user_security_settings` row — i.e. the lockout silently did not exist for exactly the
accounts that had never configured one (fix `e257514`).

## 9. Security-relevant defects found and fixed during this engagement

| ID | Sev | Defect | Fix | Regression proof |
|---|---|---|---|---|
| RV-01 (SEC-01) | **P1** | `requestOtp()` honoured a **fixed bypass code**, generated OTPs with `Math.random()`, and **logged the OTP and phone number** | `f4481f6` | bypass rejected unless explicitly enabled in a non-production env; production refuses outright; CSPRNG codes; no OTP/MSISDN in logs — pinned by `AUTH` rows above |
| RV-05 (DBCFG-002) | **P1** | `DB_SYNCHRONIZE` resolved to **true** when the variable was absent → a production boot could let the ORM ALTER the live schema | `9d9a83b` | fail-closed resolution, never in production |
| RV-06 | **P1** | `support.*` permissions seeded to `admin` only; role-keyed resolution meant support staff could never hold them | `606e88c` | `RBAC`/`ORG` rows for support principals now pass in both directions |
| RV-09 (CORSCFG-001) | **P2** | an **empty CORS allowlist fell open**, contradicting the rule its own banner printed (`CORS_ORIGINS=(empty - reject all)`) | `dfe2078` | unconfigured allowlist rejects all browser origins |
| RV-11 (FIX-12) | **P2** | PIN-failure reporting → HTTP 500 with no settings row (lockout absent for new accounts) | `e257514` | `LOCK-000..005` |
| RV-08 | **P2** | 16 panel files tracked twice (`Admin/` + `admin/`); on a case-insensitive filesystem a fresh checkout can leave files missing or stale and the build's resolution depends on checkout order | `3fff3b0` | `src/__repoChecks__/pathCasing.test.js` (4 tests) pins the invariant |
| RV-10 (BOOTCFG-002) | **P2** | a failed bootstrap was **swallowed** (a `unhandledRejection` listener disables Node's default termination) → silent hang instead of a failed deploy | `f2175bc` | boot guard now exits non-zero and logs the reason |
| RV-14 (RV-B021) | **P1** | patient app promised a password-recovery email the platform cannot send → guaranteed dead end for a locked-out user | `d9e3f69` (app) | screen states the capability is unavailable and routes to the OTP login that works; tests pin that **no** auth endpoint is called |

## 10. Security properties verified but NOT claimed as exhaustive

* **No penetration test** was performed: no fuzzing beyond the enumerated bad-input
  classes, no chained business-logic abuse, no timing/oracle attacks.
* **No dependency vulnerability scan**: `npm audit` requires registry access, which this
  sandbox does not have. Third-party CVE status is **unknown** and must be run by the owner
  in a networked CI job before release.
* **No secrets-management review** beyond the workspace: JWT secrets and the DB password
  were read from `.env` into process environment and **never echoed** into a log, report or
  git object. The owner must still rotate anything that was ever shared — including the
  GitHub token exposed in the first message of this engagement (**RR-15**, revoke it).
* **No infrastructure review**: TLS termination, headers/HSTS, WAF, backup/restore and
  disaster recovery were out of scope of a code-and-API verification.
* **The GitHub token in this engagement's first message is treated as compromised.** It was
  not written to any git config, credential store or file.

## 11. Bottom line

Across **246 live checks** (85 security + 161 functional) there were **zero** failures
after the auditor's three wrong expectations and one argument-order bug were corrected,
**zero** 5xx responses and **zero** error-envelope breaches. Every P0/P1 defect discovered
during the engagement was fixed with a regression test before the run that produced these
numbers. The residual security items are the ones an API-level verification cannot close:
dependency CVE scanning, penetration testing, infrastructure hardening and secret rotation
(§10), plus the accepted-by-design platform-admin privilege concentration (**RR-14**).
