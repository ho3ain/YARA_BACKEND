# RELEASE TEST ENVIRONMENT REPORT (Stage 4)

What was built to make owner manual QA possible, whether it satisfies every Stage-4
requirement, and what was verified by actually using it.

---

## 1. Requirement-by-requirement compliance

| Requirement | Implementation | Evidence |
|---|---|---|
| **DB-backed QA accounts**, not in-memory stubs | Real rows in PostgreSQL 17 (`salamat_application`): users, profiles, org memberships, permissions, pharmacy, conversations, messages, notifications, prescriptions | `qa/seed-qa-accounts.mjs`; ids in `qa/out/qa-manifest.json`; every account authenticated over HTTP against those rows |
| **Only real product roles** (QA_ADMIN / SUPPORT / PHARMACIST / DOCTOR / PATIENT) | All six values of the product's own `UserRole` enum are represented — admin, support, pharmacist, doctor, patient, **caregiver**. No synthetic "tester"/"superuser" role was invented, and no account holds a permission its role does not define | `TEST-ACCOUNTS-AND-DATA.md` §2; `/auth/me` role agreement for all 10 accounts |
| **Environment-gated — must refuse in production** | `assertNotProduction(stage)` in `qa/lib.mjs` is called by the seeder, the cleanup path and both matrices; it throws when `NODE_ENV` is `production`/`prod` | source (`qa/lib.mjs:25-31`); `cleanup()` calls `assertNotProduction('QA cleanup')` |
| **Auditable** | QA data is identifiable by run id (`rvmu36g4cu`) in subjects/slugs/names; every sensitive access made during verification is recorded by the platform's own audit layer (534 audit touch-points; L2+ health views require an audited `access_reason`) | manifest `run_id`; security matrix `ORG` reason checks; manual checklist `ADMIN-005`/`ISO-006` ask the owner to confirm the audit trail |
| **Expiry** | 7-day lifetime; `expires_at = 2026-09-22T21:21:48Z` written into both the manifest and the credentials file | `qa/out/qa-manifest.json`, `qa/out/qa-credentials.json` |
| **Cleanup** | `node qa/seed-qa-accounts.mjs --cleanup` — reversible, keyed on the run tag and seeded user ids, deleting in dependency order (chat messages → participants → conversations → support categories `qa-category%` → notifications → prescriptions → …) | seeder source lines 27, 67, 464-484 |
| **No hardcoded bypass** | The harness never uses `dev-login`. Every session in every artifact came from the real `POST /auth/login` with the real bcrypt password. The platform's only bypass door is dual-gated and refused here (404 `DEV_LOGIN_DISABLED`) | security matrix `AUTH-920`; `qa-credentials.json` sessions |
| **No secrets in git** | `qa/out/` is gitignored (`.gitignore:59-60`); the credentials file is written mode **0600**; the manifest states "Contains no passwords"; `TEST-ACCOUNTS-AND-DATA.md` (committed) contains ids and emails but **no** password | `git check-ignore -v qa/out/qa-credentials.json` → ignored; `git ls-files qa/out` → empty |
| **Deterministic, traceable seed data** | Two organizations, memberships, a pharmacy, tickets with `INTERNAL` notes, prescriptions, notifications and support categories — all with stable ids recorded in the manifest, all tagged with the run id | manifest `ids`; `TEST-ACCOUNTS-AND-DATA.md` §3 |

## 2. What the environment consists of

```
salamat_backend/qa/
├── lib.mjs                        shared harness library: production guard, .env loader
│                                  (secrets into env, never echoed), DB pool, bcrypt hashing,
│                                  http(), forgedToken()/tamperedToken() negative controls,
│                                  reporter (expected+actual+evidence per row), loginWithBackoff
├── seed-qa-accounts.mjs           seeds the run (and --cleanup removes it)
├── release-security-matrix.mjs    85 live security checks
├── release-functional-matrix.mjs  161 live functional checks
└── out/                           gitignored artifacts
    ├── qa-manifest.json           run id, expiry, base url, every seeded id
    ├── qa-credentials.json        mode 0600 — run id, shared password, expiry, sessions
    ├── security-matrix-full.json  85/85 PASS
    └── functional-matrix.json     161/161 PASS
```

Live stack during verification: backend built from source and running on port 3000
(**no `/api` prefix**), PostgreSQL 17 with `salamat_application` + `salamat_acceptance`,
Redis 8.0.2.

## 3. Seed completeness — declared, not hidden

| Object | Seeded |
|---|---|
| Organizations | **2** (ORG_A 7 members, ORG_B 3 members) |
| Users / memberships / patient profiles | **10** accounts across all six roles |
| Pharmacy | **1** (`pharmacy_a`, ORG_A) |
| Support tickets | **2** (one per organization; ticket A opened by `qa.patient.a1` — verified in the DB) |
| `INTERNAL` support notes | **2** (one per ticket) — the privacy-probe payload |
| Prescriptions | **2** (one per ORG_A patient) |
| Notifications | **3** (a1, a2, b1) — including a cross-org IDOR target |
| Support categories | **2** (primary + alternate, because the product enforces one active case per customer+category) |
| **`refill_requests`** | **0** — deliberately |
| **care-network `connections`** | **0** — deliberately |
| **`content_articles`** | **0** — deliberately |

`optional_seed_failures` is **`[]`**: nothing failed. The three empty surfaces were left
empty **on purpose**, so that the manual checklist exercises the *creation* flows
(`DATA-001…003`) instead of only reading pre-baked rows. The functional matrix asserts the
emptiness (`SEED-01` refill queue empty, `CONT-03` content returns an empty list rather than
invented articles) so the gap is machine-visible rather than discovered by accident.

## 4. Verification that the environment actually works

Executed with real HTTP calls after seeding (script `/tmp/ev/verify_accounts.mjs`, results
`/tmp/ev/qa_verify.json`, plus the two committed matrices).

### 4.1 Accounts

| Check | Result |
|---|---|
| `POST /auth/login` for all 10 accounts with `{email, password}` | **10/10 → HTTP 200**, no failures, no throttle waits needed |
| `GET /auth/me` per token → role equals the seeded role | **10/10 agree** |
| Sessions obtained without any bypass | confirmed — `dev-login` refused 404 throughout |

### 4.2 Cross-account isolation

| Probe | Principal | Result |
|---|---|---|
| Read ticket A | `qa.patient.a1` (**owner**) | **200**, and the response contains **no** internal note |
| Read ticket A messages | `qa.support.a` (same org, agent) | **200**, internal note **visible** (control: the note exists) |
| Read ticket A | `qa.patient.a2` (different patient) | **404** |
| Read ticket A | `qa.support.b` (different organization) | **404** |
| Read `prescription_a1` | `qa.patient.a2`, `qa.patient.b1` | refused |
| Read `notification_a1` / mark it read | `qa.patient.a2`, `qa.patient.b1` | refused |
| `/medication/my/` | `qa.patient.b1` | 200 with **none** of `qa.patient.a1`'s medication ids |
| `/admin/users/{b1}` | `qa.admin.a` | 200 (platform-admin, by design) with the **requested** user echoed |
| `/admin/users/{b1}` | `qa.doctor.a`, `qa.support.a` | refused |

**One disputed result, settled with data rather than argument:** an early probe expected
`403` when `qa.patient.a1` read ticket A and reported FAIL on the observed `200`. A database
query showed the ticket's `opened_by` **is** that patient's `user_id`, and the response
contained no internal note. The expectation was wrong, not the platform. The stronger
property is now asserted instead (`SUP-DUAL-07`: the owner's ticket list contains their
seeded ticket, matched on the real identifier field `conversation_id`).

### 4.3 Harnesses run against this environment

| Harness | Result |
|---|---|
| `release-security-matrix.mjs` | **85 / 85 PASS** (AUTH 27, RBAC 17, ORG 11, IDOR 14, PRIV 4, IDEM 4, LOCK 6, RATE 2) |
| `release-functional-matrix.mjs` | **161 / 161 PASS**, **0** five-xx responses, **0** error-envelope breaches |

## 5. Environment limitations that constrain owner QA

| # | Limitation | Effect on manual QA | Mitigation |
|---|---|---|---|
| 1 | **No SMS/SMTP/push provider configured** | OTP is generated but not delivered and cannot be read (bcrypt-hashed) → **patient-app login cannot be completed** as-is. No email or push can be observed either | `TEMP-QA-ACCESS.md` §6: option A (real provider) or option B (`AUTH_DEV_BYPASS=true` + `AUTH_DEV_USER_PHONE=<QA patient phone>` in a dev build). Both are documented; **neither was enabled** during verification so the bypass-closed assertion stays truthful |
| 2 | **Three surfaces seeded empty** | Refill queue, care network and content show empty states until data is created | Checklist `DATA-001…003` creates the data as the first step of those flows |
| 3 | **No browser/device automation in this sandbox** | Panel and app were verified by their own suites and a real production build, not by clicks | Checklist sections B–F are the human coverage |
| 4 | **`expo export` exited 137** (OOM/killed) | Release bundling of the app is **unverified** | Run the export in a normal-capacity CI job before release (RR-11) |
| 5 | **9 backend tests / 2 suites are DB-gated skips** by default | They only run with `RUN_DB_TESTS=1` | They were executed when their fixes landed (RV-06); reported as skipped, never as passing |
| 6 | **Data expires 2026-09-22T21:21:48Z** | After that, sessions and rows are stale | Re-seed (`node qa/seed-qa-accounts.mjs`), which issues a new run id |

## 6. Judgement

The temporary QA environment meets every Stage-4 requirement that is within an auditor's
control: real database-backed accounts for real product roles only, environment-gated with a
hard production refusal, auditable, expiring, cleanly removable, free of hardcoded bypasses,
with no secret committed to git, and with deterministic traceable seed data whose gaps are
declared in the artifact rather than discovered later.

The one thing it cannot give the owner is **outbound delivery**, because that requires
credentials only the owner has. That is stated as the first item of `TEMP-QA-ACCESS.md` §6
and as the first blocking decision of the manual checklist, and it is the reason the final
verdict carries deferred items rather than being unqualified.
