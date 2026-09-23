# OpenAPI Spec Changelog

> **Required discipline for any contract change after V1.0.0 freeze.**
>
> Every PR that modifies `openapi/openapi-v1.yaml` MUST add an entry here.
> CI will fail if a contract change lacks a changelog entry.

**Current version:** V1.6.0
**Current baseline:** `openapi/openapi-v1.baseline.yaml` (still V1.0.0; V1.1.0 did not require baseline update per `openapi:diff` additive rule)
**Format:** [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)

---

## [V1.6.0] - 2026-09-23 — ADMIN DASHBOARD UPGRADE: OVERVIEW EXTENSION + TREND + HEALTH

### Added

- **`GET /admin/overview/trend`** — the admin dashboard's daily trend layer.
  Six REAL series (user_registrations, prescriptions, refills,
  support_tickets, content_interactions, connections), each ONE aggregate
  GROUP BY over a real table bucketed by UTC calendar day and completed to a
  DENSE day series server-side (count 0 = a day with zero events — completion
  of the aggregate, not fabrication). content_interactions SUMs the deduped
  count column (the same unit the per-article summary reports);
  support_tickets counts only type='support_ticket' conversations that are
  not soft-deleted. Date semantics identical to /admin/overview (ISO-8601,
  inclusive both ends, from <= to, defaults now-30d/now) plus the hard
  366-day maximum with stable codes
  `OVERVIEW.TREND_RANGE_ORDER_INVALID` / `OVERVIEW.TREND_RANGE_TOO_LONG`
  (never a silent truncation). Requires the SAME `admin.overview.read`
  permission as /admin/overview — the documented OPS-102 reuse precedent
  (same audience, same aggregate-only sensitivity class): no new permission
  row, no migration.
- **`GET /admin/overview/health`** — the dashboard's platform-health layer,
  every check measured, never guessed: api = self-report (the response being
  served is the proof), database = a live SELECT 1 through the app DataSource
  with the measured latency, redis = a real PING on a dedicated ioredis
  client when REDIS_HOST is configured (Redis is OPTIONAL in this deployment
  — unconfigured reports NOT_AVAILABLE, never a guessed HEALTHY),
  background_jobs = real BullMQ getJobCounts for the registered queue
  (notification-queue; failed > 0 → ATTENTION), notifications = real
  aggregates over notification_attempts in the last 24h (FAILED /
  DEAD_LETTERED → ATTENTION). Failures surface as UNHEALTHY with the error.
  Aggregate-only, no PII. Same `admin.overview.read` permission.

### Changed

- **`GET /admin/overview`** — backward-compatible additions to the existing
  response (all previous fields unchanged): `users.new_in_previous_range`
  (the previous equivalent window, half-open at `from` so no timestamp is
  counted in both windows), `users.change` (`delta`/`direction`, with
  `percent` ONLY when the previous window is non-empty — a "+∞%" against an
  empty previous window would be a fabricated number), the `attention` block
  (real pending counts: doctor verifications, pharmacy verifications,
  refills, support tickets — each backed by the same table its target page
  reads), and `generated_at` (the dashboard last-updated stamp).

---

## [V1.5.0] - 2026-09-20 — PHARMACY PHASE 3: STAFF + PHARMACY PROFILE + USER PROFILE

### Added

- **`GET /pharmacy/me`** — the actor's CURRENT pharmacy with SERVER-DERIVED
  scope (PharmacistContextService: active membership → ownership →
  deprecated legacy column). A client pharmacy id is never an input; the
  open search list `GET /pharmacy` is never an identity source. 404
  `PHARMACY_NOT_FOUND` when the account has no resolvable pharmacy (the
  panel's honest empty/creation state).
- `PATCH /pharmacy/{pharmacy_id}` now documents its real error contract:
  **403** cross-pharmacy (PHA-003 owner-only) and **409** duplicate
  `license_number` (DB UNIQUE — race-safe; a concurrent duplicate maps to
  the same 409, never a 500). Re-saving the SAME license is not a conflict.
- Migration `1796000000000-StaffInvitePendingUnique` (additive): partial
  UNIQUE index on `organization.staff_invites (organization_id, email)
  WHERE status = 'pending'` — the database decides the concurrent
  duplicate-invite race; the service maps 23505 → 409
  `STAFF_INVITE_ALREADY_PENDING` (same body as the pre-check).

### Changed

- **`GET /pharmacy/staff` (roster)** — `members` is now a FLAT array (was a
  nested `{members: [...]}` envelope) and each member projection carries
  `email` (auth.users) + `display_name` (user_profiles.pharmacists; null
  when no profile exists — never invented). Two batched queries for the
  whole roster (no N+1). The panel was updated in lockstep.
- **`GET /pharmacist/profile/me`** — additive projection of the actor's OWN
  contact identity (`email`, `phone_number` from auth.users), read-only for
  the user-profile page. Phone is the login identity and has NO update
  endpoint; national id, avatar upload and self-service password change do
  not exist in the backend and were NOT invented.

### Removed (SECURITY)

- **`UpdatePharmacistProfileDto.pharmacy_id`** — the self-service PATCH
  could write the deprecated `user_profiles.pharmacists.pharmacy_id`
  column, which PharmacistContextService still reads as a tier-3 fallback:
  any pharmacist could point their own profile at an arbitrary pharmacy and
  self-grant access (privilege escalation). No supported caller used the
  field; it is gone from the DTO and the spec.

---

## [V1.4.0] - 2026-09-20 — PHARMACY PHASE 2: PRESCRIPTION LIST/DETAIL/CREATE + REFILL QUEUE PROJECTION

### Added

- **`GET /pharmacist/prescriptions/{id}`** — creator-scoped prescription
  detail for the pharmacy panel. A prescription that is not the acting
  pharmacist's (or does not exist) answers 404 — no IDOR, no existence
  leakage. Deliberately NO approve/reject actions on prescriptions anywhere:
  lifecycle decisions live on the refill queue (OPS-060) only.
- **`GET /pharmacy/medication-interactions`** (`patient_id`, `medication_id`)
  — connection-gated interaction pre-check for the Create Prescription flow.
  A thin authorization wrapper around the ONE existing engine
  (DrugInteractionService / `drug_interactions`): membership pharmacy
  (server-derived, fail closed) + an ACTIVE `pharmacy` connection to the
  patient — otherwise the same uniform 404 `PATIENT_NOT_CONNECTABLE` as
  prescription creation, and the engine is never consulted. Real severities
  (LOW|MODERATE|HIGH); an empty list means "nothing matched", never "safe".
- **`PharmacyPrescriptionRow` / `PharmacyPrescriptionItemRow` schemas** — the
  safe pharmacy-facing projection (real persisted fields only + opaque
  `patient_ref` + resolved `medication_name`; no `idempotency_key` echo, no
  patient PII). Item rows expose ONLY persisted schedule fields
  (dosage/quantity/duration/instructions) — the legacy DTO-only fields
  (frequency_per_day, duration_days, suggested_times) have no columns and are
  documented as absent rather than faked.

### Changed

- **`POST /pharmacist/prescriptions`** — patient access is now gated by the
  Phase-1 Connection Architecture: the patient must exist AND hold an ACTIVE
  `pharmacy` connection to the actor's membership pharmacy. Unknown /
  unlinked / never-connected / revoked / other-org patients ALL answer the
  same `404 PATIENT_NOT_CONNECTABLE` (existence hiding; doubles as no PII
  probe). The gate runs BEFORE the idempotency replay. A successful create
  now writes the audit row `pharmacy.prescription.create` in the same
  transaction (WHO/WHAT/target + counts/refs only — no dosage or identity
  data in the audit payload). Response is the safe row projection.
- **`GET /pharmacist/prescriptions/search`** — response is now the BARE
  ARRAY this spec already published (`type: array`); the implementation's
  previous `{data, pagination}` envelope contradicted the published contract
  and broke its only consumer. Rows use `PharmacyPrescriptionRow` (adds
  `patient_ref`, resolved medication names; drops `idempotency_key`). Still
  1-based page/limit, NO total — "has next page" is inferred from the batch
  size (runbook PHR-002). `status` filter documented with the DB-pinned
  vocabulary (PENDING|ACCEPTED|REJECTED|CONVERTED|CANCELLED|EXPIRED|FILLED).
- **`GET /pharmacist/refills`** — queue rows are now a SAFE projection (PII
  minimization): raw patient UUID stays server-side; rows carry `patient_ref`
  (opaque) and `medication_name` (patient's custom label → catalog name →
  null). Envelope `{pharmacy_id, data}` and the OPS-060 status vocabulary are
  unchanged; `note` (persisted reject reason) remains on the row.
- **`GET /pharmacy/connections`** — rows additionally carry `patient_id`
  (nullable, additive): the canonical patient subject id (patients.patient_id
  — the id space prescriptions/refills key on), bridged server-side from the
  connection target in one batch query. Still pseudonymous, NOT identity
  data; it is what lets the Create Prescription form select a CONNECTED
  patient (task §15: patients are reachable only through the connection
  architecture — no PII search).

---

## [V1.3.0] - 2026-09-20 — PHARMACY PHASE 1: PATIENT↔PHARMACY CONNECTION + OPERATIONAL DASHBOARD

### Added

- **`GET /pharmacy/connections`** — pharmacy-scoped list of PHARMACY-type
  connections (the pharmacy side of the ONE shared connection contract; the
  Patient App keeps using `POST /connection-requests` + `lookup` + `accept`).
  Scope is the actor's ACTIVE membership pharmacy resolved server-side
  (canonical OPS-012 path, fail closed) — never an input, so cross-pharmacy /
  cross-org reads are impossible by construction. Safe projection only:
  opaque short patient reference (last 8 hex chars of the patient UUID),
  status, type, permissions COUNT, timestamps. **No PII, ever.**
- **`Connection.pharmacy_id`** (nullable, additive) — tenant-isolation anchor
  set at accept time for PHARMACY-type connections only; NULL for every other
  type (migration `1795200000000-ConnectionPharmacyScope`, backward-safe,
  no data rewrite; index `IX_connection_pharmacy (pharmacy_id, status)`).
- **`connection_type: pharmacy` enabled on `POST /connection-requests`** —
  reuses the existing hashed 6-digit code + QR-ref credential machinery
  (TTL, single-use, rate-limited lookup 5/min, brute-force audit trail).
  Permission vocabulary server-enforced to `[view_prescriptions,
  manage_refills]`; anything else → 403 `CONNECTION_PERMISSION_NOT_ALLOWED`
  (the pharmacy workspace is not a CRM and never receives identity
  permissions). `POST /connection-requests/{id}/accept` for pharmacy-type
  requests is membership-gated: non-pharmacist role → 403
  `CONNECTION_PHARMACY_ROLE_REQUIRED`; no active membership → 403 (fail
  closed).
- **Dashboard projection (v2):** `pharmacy_name` (real membership pharmacy
  name), `action_center` (pending/approved refill counts derived from the
  same aggregate), `prescriptions` (today / this-week / total + per-status
  distribution over the DB-pinned CHECK vocabulary), `refill_center` (5 most
  recent actionable requests, safe projection), `medication_usage` (top-5 by
  distinct prescriptions, explicit `ok|empty|insufficient_data` state).

### Changed

- **`GET /pharmacy/dashboard`** — product boundary (Pharmacy Phase-1): the
  `customers` and `inventory` aggregates are REMOVED from the dashboard
  projection (the pharmacy dashboard is an operational surface, not a CRM or
  stock-intelligence view; both capabilities remain on their own operational
  endpoints/pages). The `days` query parameter existed only for the removed
  customers aggregate and is removed with it. Sole known consumer (the panel
  dashboard) migrated in the same release. `refills` semantics unchanged
  (OPS-060 vocabulary, query-derived zeros).
- **`POST /connection-requests/{id}/accept`** — now persists the request's
  `requested_permissions` onto the created Connection for ALL types (the old
  implementation stored `[]` despite its own "Populated from request"
  comment; the create DTO has always required ≥1 permission). Caregiver/
  doctor lifecycle semantics otherwise unchanged.
- QA runbook `PHR-001` updated: the honest `501` expectation is replaced by
  the real-dashboard expectation (the implementation now exists — the 501
  honesty rule still governs anything NOT implemented).

---

## [V1.2.0] - 2026-09-05 — SETTINGS SURFACES: CONSENTS, DATA PORTABILITY, APP LOCK, HEALTH CONNECTOR (ADDITIVE)

### Added

- **Tags:** `account`, `health` (2 new tags)
- **22 new paths** (SET-001..SET-014 of the Settings work):
  - `GET|PATCH /auth/settings` — account-level preferences (timezone, clock format,
    units, recorded-time policy, trends, country, language). Sparse write;
    `timezone` validated against the IANA database; `if_updated_after` → 409
    `SETTINGS_CHANGED_ELSEWHERE` instead of last-write-wins.
  - `GET|PUT /account/consents` — versioned consent matrix. A missing row means
    **not granted**; `PUT` refuses non-user-controlled purposes
    (`PURPOSE_NOT_USER_CONTROLLED`); each accepted change writes
    `audit.medical_audit_log`.
  - `GET /account/export/status`, `POST /account/export/csv`,
    `GET /account/export/jobs/{exportId}` — CSV of personal data emailed as an
    attachment (never stored server-side, no download URL), quota 3/30-day guest
    and 30/30-day account, counted from the job rows themselves so a FAILED
    delivery does not spend the allowance.
  - `GET /account/data/manifest` — per-table row counts derived from
    `information_schema` introspection, so the "what do you have on me" answer
    cannot drift from the schema.
  - `POST /account/data/erase/challenge`, `POST /account/data/erase/challenge/verify`,
    `POST /account/data/erase` — emailed
    6-digit single-use proof plus the exact confirmation phrase, then a
    transactional delete built from the same inventory.
  - `GET /account/app-lock`, `POST /account/app-lock/enable|disable|failure|verified`,
    `PATCH /account/app-lock/biometric`,
    `POST /account/app-lock/recovery/request|verify|reset` — the account-visible half
    of the app lock (PIN hash stays in the device keystore; failure counts and
    lockout live here so a reinstall does not reset them; recovery can only
    destroy the PIN, never reveal it).
  - `POST /auth/device/register`, `POST /auth/device/link` — install principals so
    guest exports and device-scoped state have a real owner key (secret stored as
    SHA-256 only).
  - `GET|PATCH /health/connector`, `DELETE /health/connector/{provider}`,
    `POST|GET /health/observations` — connector state as *reported by the device*
    (the server never infers an OS permission), consent-gated idempotent sample
    ingestion (`UNIQUE (connector_id, native_id)` + `ON CONFLICT DO NOTHING`), and
    disconnect that deletes the synced rows.
- **1 new response code usage:** `403 HEALTH_DATA_CONSENT_REQUIRED` on
  `POST /progress/share-codes` (route-level guard) and on `POST /health/observations`.

### Changed (non-breaking, additive fields only)

- `UpdateNotificationPreferencesDto` / `NotificationPreferences` gained the four
  broadcast categories (`category_product_news|health_tips|rewards|offers`),
  `hide_medication_name`, `reminder_style`, `reminder_sound` and
  `repeat_interval_minutes` (closed set `[5,10,15,20,25]` or `null`). Existing
  clients that never send them keep working: every new field is optional.

### Behavioural notes for SDK consumers

- Treatment messages are exempt from the category switches by construction
  (`NotificationRoutingService` skips the category layer for `REMINDER` /
  `ESCALATION`), so "no marketing" can never mean "no medication reminder".
- The emailed-code endpoints report `delivered: false, transport: "logging"` when
  the server has no real mail transport. Clients must render that as
  "email is not configured here" — never as success.

### Migrations

- `1789000000001` user display preferences on `auth.users`
- `1789000000002` `auth.device_principals`, `auth.data_export_jobs`,
  `consents.consent_grants`, `auth.user_security_settings`
- `1789000000003` notification preference extensions
- `1789000000004` `health.health_connectors`, `health.health_observations`
---

## [V1.1.0] - 2026-08-25 — GENERIC CONNECTION SYSTEM (ADDITIVE, NO BREAKING CHANGE)

### Added

- **Tag:** `connection` (1 new tag)
- **10 new paths** under `/connection-requests` and `/connections`:
  - `POST /connection-requests` — Create connection request (returns 6-digit code + QR ref + TTL)
  - `GET /connection-requests/:id` — Get connection request by ID (requester only)
  - `POST /connection-requests/lookup` — Resolve connection request by code XOR qr_ref (acceptor-side; throttled 5/60s)
  - `POST /connection-requests/:id/accept` — Accept connection request (creates Connection atomically)
  - `POST /connection-requests/:id/reject` — Reject connection request
  - `POST /connection-requests/:id/revoke` — Revoke connection request (requester only)
  - `POST /connection-requests/:id/regenerate` — Regenerate code + qr_ref (requester only; resets TTL)
  - `GET /connections` — List connections (paginated, filterable by type/status)
  - `GET /connections/:id` — Get connection by ID (participants + data owner)
  - `PATCH /connections/:id/permissions` — Update connection permissions (data owner only)
  - `DELETE /connections/:id` — Revoke connection (data owner only)
- **4 new schemas:**
  - `ConnectionRequestResponse`
  - `ConnectionRequestLookupResponse`
  - `Connection`
  - `CreateConnectionRequestDto`
  - `UpdateConnectionPermissionsBody`
- **1 new response:** `Gone` (HTTP 410) for consumed/expired codes
- **ConnectionType enum:** `CAREGIVER | DOCTOR | PHARMACY | FAMILY_MEMBER | CLINIC | TREATMENT_TEAM`
  - V1 exposes only `CAREGIVER` (backend enforced via `V1_ENABLED_CONNECTION_TYPES`)
- **ConnectionStatus enum:** `ACTIVE | REVOKED`
- **ConnectionRequestStatus enum:** `PENDING | ACCEPTED | REJECTED | EXPIRED | REVOKED`

### Changed

- `info.version` bumped from `1.0.0` to `1.1.0` (additive, no breaking change).
- All existing V1.0.0 paths/schemas/responses preserved unchanged (backward-compatible).

### Security Decisions (durable)

- 6-digit code: SHA-256 hashed in DB; never returned in plaintext after create.
- QR payload: opaque reference (NOT the code); hashed in DB.
- TTL: 10 minutes (configurable via `CONNECTION_CODE_TTL_MINUTES`).
- Single-use, rate-limited (Throttle 5/60s on lookup), brute-force protected.
- Self-connection rejected, duplicate connection rejected.
- Pessimistic write lock on accept (prevents concurrent accept race).
- Constant-time compare via `crypto.timingSafeEqual`.
- Permission enforcement server-side (data owner only).
- All lifecycle events audited (no tokens/codes/health data in audit metadata).

### Notes

- **CaregiverInvite (legacy) preserved unchanged** for V1.0.0 backward compatibility (deprecated, not removed).
- Email/SMS-based connection channels are NOT in V1.1.0 (deferred to V1.2+).
- 12 unit tests for `ConnectionCodeService` shipped but not run in CI (DB-less).
- Verification Gate (integration tests / E2E) NOT executed before push.

---

## [V1.0.0] - 2026-08-25 — INITIAL FREEZE

### Added

- Initial OpenAPI v1.0.0 spec (107 paths, 60+ schemas, 15 tags, 3 security schemes).
- All DTOs documented with `@ApiProperty` (Phase 4B).
- 7 reusable error responses (BadRequest, Unauthorized, Forbidden, NotFound, Conflict, RateLimited, NotImplemented).
- 2 reusable parameters (PageParam, LimitParam).
- Canonical ErrorResponse schema: `{code, message, status, correlation_id, path, timestamp, details?}`.

### Frozen Decisions

- URL path versioning (`/api/v1/`).
- ISO-8601 UTC with `Z` suffix.
- Decimal/money as string.
- Refresh token in body.
- Idempotency is best-effort.

### Notes

- Communication module: 1 stub endpoint (returns 501).
- PharmacyMedication: 3 stub endpoints (return 501).
- 5 endpoints added in Phase 4F as drift cleanup (intake-logs, adherence, pharmacist refills).

---

## How to Add a New Entry

For a V1.0.x patch (e.g. typo fix):

```markdown
## [V1.0.1] - YYYY-MM-DD

### Fixed
- Description of the typo fix.
```

For a V1.1.0 (backward-compatible addition):

```markdown
## [V1.1.0] - YYYY-MM-DD

### Added
- New endpoint or schema.

### Changed
- (Backward-compatible change to existing behavior.)
```

For a V2.0.0 (breaking):

```markdown
## [V2.0.0] - YYYY-MM-DD

### Breaking Changes
- List every breaking change with a migration recipe.
- Bump `info.version` in the spec.
```

---

## CI Enforcement

The CI workflow at `.github/workflows/contract-lint.yml` runs on every PR and:

1. Lints the spec (`openapi:lint`).
2. Cross-checks paths against source (`openapi:validate-paths`).
3. Diffs the PR spec against `openapi/openapi-v1.baseline.yaml` (`openapi:diff`).
4. **Fails the build** if any breaking change is detected without a corresponding baseline update.

To intentionally introduce a breaking change:

1. Make the change in `openapi/openapi-v1.yaml`.
2. Add an entry to this CHANGELOG (under the new version).
3. Run `npm run openapi:baseline` to update the baseline.
4. Get PM approval before merging.

> ⚠️ **Baseline updates are gated by PM approval.** Do not commit `openapi-v1.baseline.yaml` updates without a code review from the project manager.

---

## Related Documents

- `../api context/phase-4e/VERSIONING.md` — semver for the API contract
- `../api context/phase-4e/CHANGELOG.md` — high-level contract changelog
- `../api context/phase-4e/FRONTEND-HANDOFF.md` — may-assume / must-not-assume
- `PHASE-4F-REPORT.md` — Phase 4F execution report
