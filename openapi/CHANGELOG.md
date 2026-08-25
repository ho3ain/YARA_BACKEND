# OpenAPI Spec Changelog

> **Required discipline for any contract change after V1.0.0 freeze.**
>
> Every PR that modifies `openapi/openapi-v1.yaml` MUST add an entry here.
> CI will fail if a contract change lacks a changelog entry.

**Current version:** V1.0.0
**Current baseline:** `openapi/openapi-v1.baseline.yaml`
**Format:** [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)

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
