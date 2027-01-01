# OpenAPI Spec Changelog

> **Required discipline for any contract change after V1.0.0 freeze.**
>
> Every PR that modifies `openapi/openapi-v1.yaml` MUST add an entry here.
> CI will fail if a contract change lacks a changelog entry.

**Current version:** V1.9.0
**Current baseline:** `openapi/openapi-v1.baseline.yaml` (still V1.0.0; V1.1.0 did not require baseline update per `openapi:diff` additive rule)
**Format:** [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)

---

## [V1.9.0] - 2027-01-01 — TASK-BE-003 (API-002): NEW READ ENDPOINT `GET /calendar/month`

Contract `API-002` (`contracts/api/API-002-calendar.md` in `YARA-control-center`,
DRAFT V1.8.0, owner decisions a–e). Additive minor version:

### Added

- New path `GET /calendar/month` (tag `calendar`; roles `patient`, `caregiver`;
  bearer auth). Query: `month` (required, `YYYY-MM`), `patient_id` (optional
  UUID). Returns the month in the subject patient timezone (fallback
  `Asia/Tehran`): `refill_runout_days` (stored
  `medication_inventory.depletion_estimated_at`, as stored), `refill_in_progress`
  (per runout day), `streak_days` (`currentStreak`/`longestStreak`, identical
  rule as `GET /reminders/streak`), `appointment_days` (actor-visible bookings
  with a slot start in the month, computed by the endpoint; `GET /booking/mine`
  is not changed) and `report` (per-day rows identical to
  `GET /reminders/performance` plus month totals with month-level
  `completionRate`).
- New schemas: `CalendarMonthResponseDto`, `CalendarReportDto`,
  `CalendarReportDayDto`, `CalendarReportTotalsDto`, `CalendarStreakDto`.
- New module `src/modules/calendar` (controller, service, DTOs) — read-only,
  no writes, no changes to any existing endpoint, response, or schema.

### Notes

- `info.version` is now `1.9.0`. 920 → 921 paths. No existing path, schema, or
  response shape was modified (verified by diff: additions plus the version
  line only).
- Appointment-day status filter: no status filter (same set as
  `GET /booking/mine`) — PENDING DISCOVERY item 1 of API-002 §7, confirmed
  default by the orchestrator.
- `refill_runout_days`/`refill_in_progress` return stored values without
  recompute at read time; the stale-value limitation is documented in
  API-002 §7 item 3.

---

## [V1.8.0] - 2027-01-01 — FEAT-001 (API-001 §4): RESPONSE SCHEMAS FOR THE 10 REMINDER/PROGRESS ENDPOINTS

Task `TASK-BE-001`, contract `API-001` §8 Q6. Additive minor version:
response schemas were added where the spec previously declared an empty
`200`/`201` (`description: ''`, no content). **No runtime behaviour
change** — the schemas document exactly what the services already
returned; Swagger response decorators were added to the controllers
(`reminder-response.dto.ts`, `progress-person-response.dto.ts`) as the
source for the next `openapi:generate`. `info.version` is now `1.8.0`.

### Added

- **`GET /reminders/today`**, **`GET /reminders/history`** — `200` is now an
  array of `ReminderOccurrenceResponseDto`. Selection and ordering use the
  effective time `override_time ?? due_at`; both endpoints generate the
  requested occurrences before reading and are not past-only. The nested
  `reminder` is `ReminderResponseDto`; its `patient_medication`/`entity`
  presentation objects (and merged `metadata` medication fields) are
  present only on today/history medication rows when hydration succeeds.
- **`POST /reminders/occurrences/{id}/complete`**,
  **`POST /reminders/occurrences/{id}/skip`**,
  **`POST /reminders/occurrences/{id}/undo`** (201) and
  **`PATCH /reminders/occurrences/{id}`** (200) — `ReminderOccurrenceResponseDto`
  (single updated occurrence, with joined `reminder`).
- **`POST /reminders`** (201) — `ReminderResponseDto` (the created reminder;
  `patient_id` resolved from the actor, `user_id` legacy/deprecated).
- **`GET /reminders/performance`** — array of `ReminderPerformanceDayDto`,
  one row per patient-local day sorted by `date`:
  `{date, total, completed, skipped, missed, pending, completionRate}`.
  `pending` counts every status other than completed/skipped/missed;
  `completionRate` is `completed/total*100` (percentage points, `0` when
  `total` is `0`).
- **`GET /reminders/streak`** — `ReminderStreakDto`
  `{currentStreak, longestStreak}`. A successful day is `total>0`,
  `completed>0`, `missed=0`, `skipped=0`; the current streak counts
  consecutive successful patient-local days ending yesterday.
- **`GET /progress/persons`** — array of `ProgressPersonDto`
  (`PersonSummary` from `listPersons`): `{patient_id, display_name,
  relation, is_self, timezone, avatar_color, avatar_icon,
  profile_picture_url, permitted_tabs}`.
- **Schemas**: `ReminderResponseDto`, `ReminderOccurrenceResponseDto`,
  `ReminderPerformanceDayDto`, `ReminderStreakDto`, `ProgressPersonDto`,
  `ReminderPatientMedicationPresentationDto`,
  `ReminderCatalogMedicationPresentationDto`,
  `ReminderEntityPresentationDto`.
- **Occurrence `status` is the lowercase backend enum**
  (`due|completed|skipped|missed|cancelled`). Any uppercase status union
  on a client is a client-side assumption this contract does not confirm
  (flagged to the mobile task under `TASK-BE-001` Step 1).

### Non-contractual internal fields (API-001 §8 Q3)

`ReminderOccurrenceResponseDto.claim_token`, `claimed_at`,
`dispatched_at` and `delivery_failed_at` are internal dispatch fields
that the entity payload happens to carry today. They are documented in
the schema **only to be marked `NON-CONTRACTUAL` (`deprecated: true`)**:
clients must not read them, and removing them later needs no contract
version bump by itself. `ReminderResponseDto.user_id` and `is_active`
are likewise deprecated legacy mirrors of the canonical fields.

### Recorded breaking changes vs the V1.0.0 baseline (TASK-BE-001 Step 3)

Documented as they are, per owner decision (`API-001` §8); **not
reversed** in this change:

- **`/auth/dev-login` removed** from the spec (path present in the
  V1.0.0 baseline, absent now).
- **`RegisterInstallDto.secret` is no longer required** (required-field
  downgrade detected by `openapi:diff` against the baseline).

The baseline file is deliberately **not** refreshed here
(`openapi/openapi-v1.baseline.yaml` stays V1.0.0); refreshing it is a
separate owner decision (`API-001` §5).

---

## [V1.7.0] - 2026-09-27 — QUICK PRESCRIPTION: PHARMACIST TEMPLATES + FAVORITE MEDICATIONS

### Added

- **`GET /pharmacist/prescription-templates`** — the acting pharmacist's own
  reusable prescription templates. Owner-scoped by construction (every query
  filters `pharmacist_id`); this product has no team-sharing model, so one
  pharmacist never sees another's rows. `search` (name substring),
  `include_archived` (default false) and `limit` (1-100, default 50) are all
  SERVER-side, so the browser never downloads the whole library to filter
  locally. Ordering is favorites-first, then most recently used, then most
  recently edited — a filing order, never a clinical ranking. Response rows
  carry the catalog display fields (`medication_name`, `strength`,
  `dosage_form`) resolved at read time in ONE query (no N+1, no stored
  snapshot): a renamed medication shows its current name, a removed catalog row
  shows an honest null.
- **`POST /pharmacist/prescription-templates`** — "Save as template". Items are
  validated against the real medication catalog before insert (400
  `Invalid medication_id(s)`), and a template may not list the same medication
  twice (400 `PRESCRIPTION_TEMPLATE_DUPLICATE_MEDICATION`) — the SAME rule the
  prescription create flow lives by, so applying a template always yields a
  submittable draft rather than a form the pharmacist must repair. Live names
  are unique per pharmacist (409 `PRESCRIPTION_TEMPLATE_NAME_TAKEN`, partial
  unique index `WHERE archived_at IS NULL` so a name can be reused after
  archiving). NO patient field is accepted — the DTO is whitelisted, so patient
  identity cannot be persisted even by a hand-built request.
- **`PATCH /pharmacist/prescription-templates/{templateId}`** — partial edit of
  name and/or items. Editing a template NEVER affects prescriptions already
  created from it: a submitted prescription stores its own copied item rows and
  holds no template reference, so history stays immutable.
- **`POST /pharmacist/prescription-templates/{templateId}/duplicate`** — deep
  copy into a new template (the two rows never share mutable state). The copy
  inherits the SOURCE row's `pharmacy_id`, so this path cannot widen scope.
  Optional `name` lets the caller own the wording (the panel is Persian; the
  backend stays language-neutral), falling back to a "(copy)" suffix.
- **`POST /pharmacist/prescription-templates/{templateId}/archive`** — soft
  delete. The row keeps its history and stays readable by its owner but
  disappears from normal selection. Idempotent: archiving an already archived
  template returns it unchanged instead of erroring. Never touches
  prescriptions created from the template.
- **`POST /pharmacist/prescription-templates/{templateId}/favorite`** — an
  explicit boolean setter, not a blind toggle, so a repeated click cannot flip
  the star the wrong way. Favorites are always the pharmacist's own choice —
  never inferred from usage, patient data or any clinical signal.
- **`POST /pharmacist/prescription-templates/{templateId}/use`** — records that
  a template was applied to a draft (`use_count`, `last_used_at`), which is
  what powers "recently used" ordering. Purely descriptive metadata; an
  archived template answers 404 `PRESCRIPTION_TEMPLATE_ARCHIVED`.
- **`GET /pharmacist/favorite-medications`** — the pharmacist's explicitly
  starred medications, newest first, catalog display fields resolved in one
  query. A private shortcut list: never presented as a recommendation, never
  derived from patient data.
- **`POST /pharmacist/favorite-medications`** — stars a catalog medication.
  The id is validated against the catalog (400 `Invalid medication_id`) and the
  `(pharmacist_id, medication_id)` primary key makes starring idempotent, so a
  double-click never surfaces as an error.
- **`DELETE /pharmacist/favorite-medications/{medicationId}`** — owner-scoped
  removal; a medication that is not this pharmacist's favorite answers 404
  `FAVORITE_MEDICATION_NOT_FOUND`, so no cross-owner write is possible.
- **Schemas**: `PrescriptionTemplateRow`, `PrescriptionTemplateItemRow`,
  `PrescriptionTemplateItemDto`, `CreatePrescriptionTemplateDto`,
  `UpdatePrescriptionTemplateDto`, `DuplicatePrescriptionTemplateDto`,
  `SetTemplateFavoriteDto`, `FavoriteMedicationRow`,
  `AddFavoriteMedicationDto`, `FavoriteMedicationRemovalResult`.
- **Storage** (additive, new tables in the EXISTING `prescription` schema —
  migration `1798000000000-PrescriptionProductivity`):
  `prescription.prescription_templates` (jsonb `items`, `is_favorite`,
  `archived_at`, `last_used_at`, `use_count`) and
  `prescription.pharmacist_favorite_medications` (composite PK).

### Explicitly NOT clinical decision support

These endpoints are a workflow/productivity surface. They recommend no
medication, dosage, duration or treatment, infer nothing from patient data, and
expose no "suggested"/"recommended" semantics. Templates are authored by the
pharmacist from their own prior work; reuse copies data into a NEW draft and
never edits a submitted prescription.

### Unchanged (deliberately)

- `POST /pharmacist/prescriptions`, `GET /pharmacist/prescriptions/search`,
  `GET /pharmacist/prescriptions/{id}` — same contracts, same
  connection-gated authorization, same creator-scoped rows. The quick-create
  flow reuses them as-is (previous-prescription reuse and recent medications
  are derived from the existing creator-scoped search, which already returns
  full item rows).
- Refill endpoints and state machine — untouched.
- Connection endpoints, states, permissions, consent and privacy model —
  untouched (a separate future sprint owns Connection).
- No new permission codes: the surface sits behind the same
  `@Roles('pharmacist')` guard as the existing pharmacist prescription routes,
  with ownership enforced per query.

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
