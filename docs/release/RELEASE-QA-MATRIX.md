# RELEASE QA MATRIX (Stage 2B)

Backend functional QA, executed against the **live** platform: a running Nest instance
(port 3000), real PostgreSQL 17 (`salamat_application`), real Redis 8.0.2, real JWTs
obtained through `POST /auth/login` with real bcrypt credentials from the seeded QA
environment (`run_id rvmu36g4cu`).

* Harness: `qa/release-functional-matrix.mjs` (committed `16abdad`)
* Artifact: `qa/out/functional-matrix.json` (gitignored — contains no credentials, but the
  whole `qa/out/` tree is excluded from git by policy)
* Console log: `/tmp/ev/functional_run.log`
* **Result: 161 / 161 PASS · 0 FAIL · 0 five-xx responses · 0 error-envelope breaches**

Security-focused checks (401/403/org-isolation/IDOR/rate-limit/idempotency/lockout) live
in `RELEASE-SECURITY-REPORT.md` (85/85 PASS). Together: **246 live HTTP checks, all
passing.**

---

## 1. How expectations were set (and why that matters)

A per-endpoint table of "correct answers" would have to be **invented**, and an invented
expectation is how a harness produces fake green. Every expectation here is therefore one
of:

**A. Invariants that hold for any well-behaved HTTP API**

| Invariant | Rule |
|---|---|
| `INV-NOAUTH` | secured operation without a token → **401** |
| `INV-FORGED` | token signed with a different secret → **401** |
| `INV-ROLE` | authenticated principal of the wrong role → **403 or 404** |
| `INV-OTHERID` | valid uuid belonging to somebody else → **403 or 404** |
| `INV-UNKNOWN` | syntactically valid, nonexistent uuid → **404** |
| `INV-MALFORM` | path parameter that is not a uuid → **4xx, never 5xx** |
| `INV-BODY` | empty / missing-field / wrong-typed / 70 KB body → **4xx, never 5xx** |
| `INV-PAGE` | `limit=-1`, `limit=100000`, `page=abc`, `limit=0&page=0` → refused or clamped, **never 5xx**, and any 200 returns a **bounded** array |
| `INV-NO5XX` | no scenario anywhere returns **5xx** (global) |
| `INV-ENVELOPE` | every observed 4xx carries `{ code, message }` (global) |
| `INV-JSON` | every 2xx carries a JSON body |
| `INV-HAPPY` | the authorized principal gets a 2xx on the documented path |

**B. Endpoint facts read out of the source**, not guessed:

* `CreateTicketDto` requires `subject` + `category_id` + `initial_message`; the header is
  `Idempotency-Key` (principal-scoped); one active case per (customer, category);
  throttled 20/min.
* `GET /support/tickets/{id}/customer-context` requires `access_reason`, validated by
  `IsIn` — only `ticket_id` is accepted.
* OTP codes are bcrypt-hashed (cost 10), never returned, never logged. Negative OTP
  probes deliberately use an **unknown** phone (`+989150000000`) so no QA account's live
  challenge is consumed.
* A ticket row's identifier field is `conversation_id` (observed shape:
  `conversation_id, subject, status, priority, category_id, assignee_id, escalated,
  created_at, updated_at`).

**C. Targets resolved from the live OpenAPI document at run time.** A target that is not
served is reported, never assumed to work.

## 2. Coverage by surface

| Block | Checks | Surface |
|---|---|---|
| `FUN` | 1 | all 9 QA principals re-authenticated for this run (tokens live 15 min; reusing stored sessions previously produced a wall of bogus 401s) |
| `AUTH` | 10 | `GET /auth/me`; `POST /auth/login` — valid credential, wrong password (and **no token in the response**), unknown email, wrong DTO shape (`identifier` instead of `email` → 400), empty body → 400 |
| `OTP` | 6 | `POST /auth/phone/request-otp` accepted for a real QA phone; **the 6-digit code never appears in the response**; the response does not claim delivery when no provider is configured; unknown phone → not 5xx; `verify-otp` without an issued challenge → 4xx; malformed phone/code → 400 |
| `SUP` | 41 | ticket list (dual audience, 7 dedicated checks), ticket detail, messages, `customer-context` (5 checks on `access_reason`), creation (5 checks: missing idempotency key refused, missing fields → 400 **with actionable field errors**, nonexistent category refused, staff principal not silently accepted as a customer) |
| `ADM` | 29 | `/admin/users/` list + detail (incl. the platform-admin design checks), `/admin/organizations/` |
| `MED` | 14 | `/medication/my/` self-scope + cross-user non-leakage + direct object read |
| `PRESC` | 13 | `/patient/prescriptions/my` |
| `REFILLS` | 13 | `/pharmacist/refills` (incl. the empty-queue declaration) |
| `DOC` | 13 | `/doctor/patients/` |
| `NOTIF` | 12 | `/notifications/` list + read state transitions (own / somebody else's / nonexistent) |
| `CONT` | 4 | `/content/articles` guarded (401), served to a patient, **empty when unseeded**, and a patient cannot create content |
| `LOCK` | 2 | `GET /account/app-lock` read-only probe (owner served, unauthenticated 401) — the lockout *behaviour* is proven in the security matrix (`LOCK-000..005`) |
| `SEED` | 1 | declares the seed gap: pharmacy refill queue is **empty** in the seeded run |
| `INV` | 2 | global no-5xx and error-envelope invariants |

## 3. Results that carry product meaning (not just status codes)

| Check | Observed | Why it matters |
|---|---|---|
| `SUP-DUAL-02` | pharmacist → `GET /support/tickets/` = 200 with **0 rows** | the staff inbox needs `support.ticket.read`, live-checked and deny-audited; a staff principal without it sees nothing rather than being handed the queue |
| `SUP-DUAL-04` | support (ORG_A) → **non-empty** inbox | positive control: the permission really grants the queue, so the empty pharmacist result is scoping, not a broken endpoint |
| `SUP-DUAL-06/07` | ticketless patient → 0 rows; owner → sees their own seeded ticket | the dual-audience route is server-scoped per relationship |
| `SUP-CTX-01/02` | `customer-context` without `access_reason`, and with `access_reason=because` → refused | sensitive health context is only served with an audited, whitelisted reason |
| `MED-MY-SCOPED-01` | patient.b1's own view contains **none** of patient.a1's medication ids | a self-scoped route cannot be used to read somebody else's data |
| `ADM-USER-DESIGN-02` | admin read echoes the **requested** `user_id` | no id substitution on the most privileged surface |
| `AUTH-LOGIN-03` | wrong password → **no token in the body** | authentication failure cannot be talked into a session |
| `AUTH-LOGIN-05` | `{identifier, password}` → **400** | DTO validation is real; the contract is `email + password` |
| `OTP-02` | no 6-digit code anywhere in the OTP response | the secret stays server-side (bcrypt-hashed) |
| `OTP-03` | response states the code was **not** delivered | no fake provider success (see `RELEASE-TRUTHFULNESS-AUDIT.md`) |
| `CONT-03` | unseeded content surface returns an **empty list** | the platform does not invent articles to look alive |
| `SEED-01` | refill queue empty | the gap is declared in the artifact, and the manual checklist starts by creating a refill |
| `INV-NO5XX` | **0** five-xx across 161 checks | no unhandled path — including malformed uuids, 70 KB payloads and pagination abuse |
| `INV-ENVELOPE` | **0** breaches | every 4xx carries `{code, message}`, so clients can branch on stable codes |

## 4. Three expectations this harness got wrong (auditor errors, corrected upward)

A first run reported **3 FAILs**. All three were the auditor's expectation, not a platform
defect. Each was replaced with a **stricter** assertion — never deleted, never relaxed.

| # | Wrong expectation | Reality (verified in source/DB) | Replacement |
|---|---|---|---|
| 1 | pharmacist → `GET /support/tickets/` must be 403 | the route is documented on the handler as a **DUAL AUDIENCE** list: staff inbox (requires `support.ticket.read`, live-checked, deny-audited) ∪ the actor's own tickets. 200 + empty list is correct | `SUP-DUAL-01..07` (7 checks incl. a positive control for the support inbox and an owner-sees-own-ticket check keyed on the real `conversation_id` field) |
| 2 | patient.b1 → `GET /medication/my/` must be 403 | `/my` is **self-scoped**; every patient legitimately reads their own list | `MED-MY-SCOPED-01/02` — cross-user non-leakage by id comparison, plus a direct object read of another patient's medication |
| 3 | admin → `GET /admin/users/{other-org user}` must be 403/404 | the **platform-admin model** carries no org scope (verified design decision, `RR-14`) | `ADM-USER-DESIGN-01..04` — admin gets the requested user (echo check) while doctor **and** support are refused on the same path |

A fourth, purely mechanical harness bug is recorded for completeness: `lib.mjs` declares
`expectStatus(id, name, res, expected, evidence)` and the first draft passed `expected` and
`res` the other way round, producing **74 bogus FAILs** with `actual=undefined`. A local
wrapper now fixes the argument order in one place. No platform behaviour was involved.

## 5. What this matrix does NOT cover (declared)

1. **Not every one of the 334 operations.** The matrix targets the surfaces that carry the
   product (auth, OTP, support, admin, medication, prescriptions, refills, doctor,
   notifications, content, app-lock). Exhaustive per-operation functional testing of all
   334 was not performed; the invariant batteries are reusable and the harness resolves
   targets from the live document, so extending it is mechanical.
2. **No destructive write scenarios** beyond ticket creation: no delete/update cascades
   were exercised against seeded rows, because the same seed backs the manual QA
   checklist.
3. **No load/soak testing.** Throttle behaviour is proven at the documented limit
   (security matrix `RATE-000/001`), not under sustained load.
4. **No N+1 query profiling** was run in this environment (see
   `RELEASE-AUTOMATED-QA-REPORT.md` §6 for what was done instead).
5. **Client-side behaviour** (panel pages, app screens) is covered by their own suites, not
   by this HTTP matrix.
