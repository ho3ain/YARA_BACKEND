# TEMP QA ACCESS (Stage 4)

How to reach the temporary QA environment, what to log in with, and the two decisions only
the owner can make. Everything here was verified by running it.

---

## 1. What is running

| Service | Where | How it was started |
|---|---|---|
| Backend API | **port 3000**, all interfaces | `npm run build && node dist/src/main.js` (the `start:prod` script now points at the emitted entry — that was broken at baseline, RV-04) |
| PostgreSQL | 17, local | databases `salamat_application` (live) and `salamat_acceptance`; migrations applied by the `migrator` role |
| Redis | 8.0.2, local | used by the notification worker/dispatch path |
| Panel | not left running | start on demand (below) |
| Patient app | not left running | start on demand (below) |

## 2. The API has NO `/api` prefix

This trips everyone up, and it tripped up this audit first.

| | |
|---|---|
| Real endpoints | `http://<host>:3000/auth/login`, `/support/tickets`, `/admin/users` … |
| Swagger UI | `http://<host>:3000/api/docs` |
| OpenAPI JSON | `http://<host>:3000/api/docs-json` |

`src/main.ts` contains no `setGlobalPrefix`; only Swagger is mounted under `api/docs`. Both
clients are configured correctly for this (panel `REACT_APP_API_URL`, app
`EXPO_PUBLIC_API_BASE_URL`, neither with `/api`).

Quick smoke test that requires no credentials:

```bash
curl -i -s http://127.0.0.1:3000/auth/me | head -3      # -> 401 (guards alive)
curl -i -s -X POST http://127.0.0.1:3000/auth/dev-login | head -3   # -> 404 DEV_LOGIN_DISABLED
curl -s http://127.0.0.1:3000/api/docs-json | head -c 120           # -> the OpenAPI document
```

## 3. Signing in

Credentials: see `TEST-ACCOUNTS-AND-DATA.md` §1. Ten accounts, one shared run password,
stored in `qa/out/qa-credentials.json` (mode `0600`, gitignored).

```bash
cd salamat_backend
PW=$(node -e "console.log(JSON.parse(require('fs').readFileSync('qa/out/qa-credentials.json','utf8')).password)")
curl -s -X POST http://127.0.0.1:3000/auth/login \
  -H 'content-type: application/json' \
  -d "{\"email\":\"qa.admin.a.rvmu36g4cu@yara-qa.example.com\",\"password\":\"$PW\"}" | head -c 300
```

* The login body is **`{email, password}`**. `{identifier, password}` returns **400** — DTO
  validation is real.
* Access tokens live **15 minutes**. If a script starts returning 401s after a while, that
  is expiry, not a regression (this exact confusion produced 23 bogus failures during the
  audit; the harnesses now re-authenticate per run).
* Login is throttled (~100/min). If you get **429**, honour `retry-after` and wait — do not
  conclude that authentication is broken.

## 4. Panel

```bash
cd salamat_panel
REACT_APP_API_URL=http://<host>:3000 npm start        # dev server
CI=true REACT_APP_API_URL=http://<host>:3000 npx react-scripts build   # production build (verified: exit 0)
```

* The build **fails closed** if `REACT_APP_API_URL` is missing — that is intended (ops-122),
  not a bug.
* Log in at `/login` with any of the ten accounts; each role lands in its own workspace.
* The diagnostics layer attaches the backend **request id** to incidents: when something
  fails, copy that id into the bug report — it is the fastest path to the server log line.

## 5. Patient app

```bash
cd salamat_patientApp
EXPO_PUBLIC_API_BASE_URL=http://<host>:3000 npx expo start
```

* A physical device must be able to reach `<host>:3000` — use the LAN address, not
  `localhost`. The committed `.env` in this workspace points at `10.232.149.30:3000`; the
  dev fallbacks in `src/config/env.ts` are the Android emulator address
  (`169.254.0.21:3000`) and `localhost:3000`.
* **Login is phone + OTP only.** See §6 — this is the blocking decision.
* The dev-login button appears **only** in a dev build (`__DEV__`), and the backend refuses
  the call unless the bypass flag is set.

## 6. The OTP problem — pick one (blocking for app QA)

With **no SMS provider configured**, `POST /auth/phone/request-otp` returns **200** and
states plainly that the code was **not delivered**. The code is stored **bcrypt-hashed**, so
it cannot be read out of the database, and it is never logged or returned. This is correct
behaviour (a provider must not fake success) with an inconvenient consequence: you cannot
complete app login as-is.

| Option | Steps | Trade-off |
|---|---|---|
| **A — real SMS provider (recommended)** | Add the provider credentials to the backend environment (`SMS_PROVIDER` / `KAVENEGAR_API_KEY` or your chosen provider), restart, then request an OTP for `+989151388422` (`qa.patient.a1`) | Tests the real production path, including delivery. Requires credentials you own. Note the QA phone numbers are from a reserved range and are **not** real subscribers — point the provider at a test destination you control, or use a number you own in a fresh QA account |
| **B — dev-login in a dev build** | In a **non-production** environment: set `AUTH_DEV_BYPASS=true` **and** `AUTH_DEV_USER_PHONE=+989151388422`, restart the backend, run a **dev** build of the app, tap the dev-login button | Fast, no credentials needed, and you land on the **seeded** QA patient with real org data (verified in source: `AuthService.devLogin()` looks the user up by phone number and only creates one if absent). It is a bypass door: unset both variables afterwards, and never do this anywhere reachable |
| **C — skip app QA** | Test the panel and the API only | Leaves section F of the manual checklist unverified |
| **D — print the OTP to the API server console (local dev only)** | On a **non-production** backend: set `AUTH_OTP_CONSOLE=true`, restart, request an OTP in the app, read the `[DEV-OTP] code for +98912***…: NNNNNN` line from the API server console/logs, type it into the app | Exercises the **real** login path (request → verify → session) with a fresh per-request code, no dev-login door needed. The code lives only on the server console — never in an SMS, response body, or (outside this flag) any log; the flag is ignored outright under `NODE_ENV=production`. Unset it when you are done |

**Not executed during this verification:** option B was deliberately **not** enabled, so the
security matrix could assert truthfully that the door is closed (404 `DEV_LOGIN_DISABLED`).
If you enable it, re-run `node qa/release-security-matrix.mjs --json` afterwards and expect
the `AUTH-920` check to FAIL until you unset the flag — that failure is the guard working.

## 7. Database and cache access

Secrets are read from `.env` into the environment; never type them into a shell history or a
report.

```bash
cd salamat_backend && set -a && . ./.env && set +a
PGPASSWORD="$DB_PASSWORD" psql -h "${DB_HOST:-127.0.0.1}" -p "${DB_PORT:-5432}" \
  -U "${DB_USERNAME:-postgres}" -d salamat_application -c '\dt *.*' | head -30

# who opened QA ticket A? (this is how the audit settled a disputed isolation probe)
PGPASSWORD="$DB_PASSWORD" psql -h 127.0.0.1 -U "$DB_USERNAME" -d salamat_application \
  -c "select conversation_id, opened_by from communication.chat_conversations where conversation_id='809685b1-40ea-4921-b83e-644928d8d7d0';"

redis-cli ping      # -> PONG
```

## 8. Re-seeding and cleanup

```bash
cd salamat_backend && set -a && . ./.env && set +a
node qa/seed-qa-accounts.mjs            # new run id, new credentials, 7-day expiry
node qa/seed-qa-accounts.mjs --cleanup  # remove everything a run created, in dependency order
node qa/release-security-matrix.mjs --json    # 85 checks
node qa/release-functional-matrix.mjs --json  # 161 checks
```

Both harnesses and the seeder call `assertNotProduction(...)` and **refuse to run** when
`NODE_ENV=production`. Artifacts land in `qa/out/`, which is gitignored.

## 9. Troubleshooting

| Symptom | Real cause | Fix |
|---|---|---|
| `404 Cannot POST /api/auth/login` | the `/api` prefix does not exist | drop `/api` |
| Everything returns 401 suddenly | 15-minute access tokens expired | re-authenticate |
| Login returns 429 for every account | the throttle budget was just exhausted (the security matrix does this on purpose) | wait out `retry-after`, or re-run with `loginWithBackoff` (the harnesses already do) |
| `POST /support/tickets` refused | `Idempotency-Key` header is **required** | send a fresh key per attempt; reusing a key with a different body is a **409 conflict** by design |
| Second ticket in the same category refused | one active case per (customer, category) | use `support_category_alt` (`3dc1ee7a-…`) or close the open case |
| `customer-context` refused | `access_reason` is required and validated (`IsIn`) | use `?access_reason=ticket_id` |
| App shows «خطای غیرمنتظره» on forgot-password | that was defect RV-14 | fixed at app `d9e3f69`: the screen now says email recovery is unavailable and routes to OTP login |
| Pharmacy dashboard/analytics empty with a 501 | intentional | `NotImplementedException` — "not implemented in this release"; no invented metrics |

## 10. Safety rules for this environment

1. It is a **verification** environment. `NODE_ENV` must never be `production` here, and the
   harnesses enforce that they will not run if it is.
2. Never commit `qa/out/`, `.env`, a password, a JWT or a phone-numbered credential.
3. If you enable `AUTH_DEV_BYPASS`, unset it when you are done and re-run the security matrix.
4. QA emails use a non-resolving domain and QA phones use a reserved range — do not point a
   real provider at them without a test destination you control.
5. The data expires **2026-09-22T21:21:48Z**. After that, re-seed rather than resurrecting.
