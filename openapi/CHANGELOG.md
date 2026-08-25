# OpenAPI Spec Changelog

> **Required discipline for any contract change after V1.0.0 freeze.**
>
> Every PR that modifies `openapi/openapi-v1.yaml` MUST add an entry here.
> CI will fail if a contract change lacks a changelog entry.

**Current version:** V1.1.0
**Current baseline:** `openapi/openapi-v1.baseline.yaml` (still V1.0.0; V1.1.0 did not require baseline update per `openapi:diff` additive rule)
**Format:** [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)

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
