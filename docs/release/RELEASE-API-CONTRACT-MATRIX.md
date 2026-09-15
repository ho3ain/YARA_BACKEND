# RELEASE API CONTRACT MATRIX (Stage 1)

Client ↔ backend contract audit, performed against the **live** OpenAPI document of a
**running** backend (PostgreSQL 17 + Redis 8.0.2 attached), not against a committed
snapshot.

---

## 1. Reference document

| Property | Value |
|---|---|
| Source | `GET /api/docs-json` from the running instance (port 3000) |
| Fetched | twice, independently; both responses byte-identical (220 667 bytes) |
| Paths | **272** |
| Operations | **334** (GET 142, POST 128, PATCH 40, PUT 8, DELETE 16) |
| Tags | 41 |
| Operations declaring a security requirement | **327** (7 public auth ops do not) |
| Operations documenting `403` | 12 |
| Operations documenting `401` | **0** ← gap, see §6 |
| Runtime route map vs document | **1:1** — 334 operations both sides, zero undocumented routes, zero phantom routes |
| Global prefix | **none.** `src/main.ts` has no `setGlobalPrefix`; only Swagger UI is mounted at `/api/docs` |

## 2. Panel contract (`salamat_panel` @ `3fff3b0`)

The panel declares every backend path it consumes exactly once in
`src/api/endpoints.js` as `{ method, path }` pairs.

| Measure | Result |
|---|---|
| Declarations extracted | **114** (extraction is complete: `method:` appears 114× and `path:` 114× in the file) |
| Served by the live API | **114 / 114** |
| Unserved | **0** |
| Method mismatches | **0** |

### 2.1 Drift found: the committed snapshot is stale by exactly one path

The panel's own contract test (`src/api/__tests__/apiContract.test.js`) validates the
registry against a **committed snapshot**, `openapi/openapi-v1.yaml`, rather than a live
document. Comparing that snapshot with the live API:

| | Paths |
|---|---|
| Committed snapshot | **273** |
| Live document | **272** |
| In snapshot, not live | **1 → `/communication`** |
| Live, not in snapshot | 0 |

`/communication` is a **phantom**: the backend module contains a forward-declared DTO
(`create-communication.dto.ts`, commented "not implemented in V1") and an **empty
controller**, so `GET /communication` → **404** on the running instance. No panel
declaration depends on it (all 114 are served), so there is **no live impact** — but the
snapshot-based gate cannot see this class of drift, and one spec text describes the route
as a 501 stub while it is in fact a 404. Logged as **RR-05 (P3)**.

## 3. Patient App contract (`salamat_patientApp` @ `d9e3f69`)

| Measure | At baseline `58dac8e` | After fix `d9e3f69` |
|---|---|---|
| Distinct backend calls extracted from source | **100** | 99 |
| Served by the live API | 99 | **99 / 99** |
| Unserved | **1 → `POST /auth/forgot-password`** | **0** |
| Method mismatches | 0 | **0** |

The single unserved call was the forgot-password flow (defect **RV-14 / RV-B021**, P1):

```
POST /auth/forgot-password  → 404
{"code":"NOT_FOUND","message":"Cannot POST /auth/forgot-password"}
```

It is absent from the live document, and there is no password-reset token, reset route or
recovery-link email anywhere in the backend. The fix **removed the call** (plus its
endpoint wrapper, request type and hook) and made the screen state truthfully that email
recovery is unavailable, routing the user to the login path that is real
(`POST /auth/phone/request-otp` → 200, `POST /auth/phone/verify-otp`). No backend feature
was invented to satisfy the client.

A second, independent extraction (direct `apiClient.<method>("…")` literals in non-test
source at the fixed HEAD) found **25 distinct paths, 25 served, 0 mismatches** —
consistent with the above.

**Templated paths** were normalized before matching (`${…}` / `{…}` → `{}`), including the
four dynamic app paths: `/conditions`, `/health/connector/${provider}`,
`/support/tickets/${ticketId}`, `/support/tickets/${ticketId}/messages`.

## 4. Base-URL and prefix agreement

| Client | Setting | Value in this workspace | Correct? |
|---|---|---|---|
| Panel | `REACT_APP_API_URL` | host:port, **no** `/api` | ✅ |
| Patient App | `EXPO_PUBLIC_API_BASE_URL` | `http://10.232.149.30:3000`, **no** `/api` | ✅ |
| Patient App dev fallback | `src/config/env.ts` | Android emulator `http://169.254.0.21:3000`, else `http://localhost:3000` | ✅ (dev only; env var wins) |
| Backend | — | routes at **root**; Swagger at `/api/docs` | — |

**Auditor error recorded for transparency:** an early probe round used an `/api/...`
prefix and produced 404s that were mistakenly read as backend defects. The prefix does not
exist. All conclusions here use root paths, and the invalidated note
("`GET /api/communication` → 404 stub") was re-derived correctly as `GET /communication`
→ 404 (empty controller).

## 5. Request/response contract facts verified live

| Contract point | Observation |
|---|---|
| Login payload shape | `LoginDto = { email, password }`. A wrong shape (`{ identifier, password }`) → **400** with field-level validation errors — DTO validation is real, not decorative |
| Auth scheme | `Authorization: Bearer <jwt>`. Wrong scheme → 401; structurally invalid token → 401; token signed with a different secret → 401; corrupted signature → 401 |
| Token lifetime | access tokens live **15 minutes** (observed: a harness reusing seeder tokens produced 401s after expiry — fixed by re-authenticating per run) |
| Idempotency | ticket creation **requires** `Idempotency-Key` (refused without it); replay with the same key does not duplicate; same key + different body → **conflict** |
| Rate limits | ticket creation throttled at its documented **20/min** per route; repeated failed logins → **429** once the global budget is exhausted |
| Unimplemented surfaces | pharmacy dashboard stats / analytics / stock update → **501 `NotImplementedException`** with explicit messages |
| Error envelope | `{ code, message }` with stable codes (`NOT_FOUND`, `NOT_IMPLEMENTED`, `DEV_LOGIN_DISABLED`, `PROVIDER_NOT_CONFIGURED`, …) mapped by `all-exceptions.filter.ts` |

## 6. Contract-level gaps that remain open

| ID | Gap | Sev | Impact |
|---|---|---|---|
| RR-05 | Committed panel snapshot contains the phantom `/communication`; snapshot-based gate cannot detect live drift | P3 | none today (no panel call depends on it); a future `/communication` declaration would pass the gate and 404 in production |
| RR-07 | **0** operations document a `401` response although guards return it | P3 | generated clients/SDKs under-model the most common auth failure |
| RR-04 | Backend serves email+password login for patients, but the app UI offers **only** phone+OTP | P2 (product) | a patient who knows their password cannot use it in the app; with no SMS provider the app is unreachable (see `TEMP-QA-ACCESS.md`) |
| RR-06 | `/communication` module ships a DTO and an empty controller | P3 | dead surface; either implement or remove |
