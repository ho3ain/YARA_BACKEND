# OPS-003 — IMPLEMENTATION REPORT (Phase 0 · OpenAPI contract gate green)

> Step: `OPS-003 — Make the OpenAPI contract gate green`
> Source of truth: `YARA_ROADMAP_OF_BUILDING_PANEL.md` · Repo: `salamat_backend`
> Status: **OPS-003 COMPLETE** · Predecessors intact: OPS-001 (`8ae61af`), OPS-002 (`f5bec55`)

## 1. Step / Status / Commits

- Step: OPS-003 (contract integrity only — no product decisions, no features).
- Starting commit: `f5bec55` (`git status --porcelain` = **0**).
- Ending commit: `feat(api): OPS-003 — OpenAPI gate green: …` (hash printed at commit time; see §Git).

## 2. Baseline OpenAPI result (reproduced this turn, exact)

`npm run openapi:check` → **exit 1**
- `openapi:lint`: **0 errors / 242 warnings** (PASS)
- `openapi:validate-paths`: **exit 1** — Code paths **224** / Spec paths **201** / **Undocumented: 24** / Deprecated: 0 / **Method mismatches: 2**
  - `GET /connection-requests`: in spec, missing in code
  - `GET /connection-requests/{param}`: in code, missing in spec
  - The 24 undocumented paths: exactly the list in §6 (matches the audited roadmap numbers verbatim).

## 3. Final OpenAPI result (exact)

`npm run openapi:check` → **exit 0**
- `openapi:lint`: **0 errors / 242 warnings** — **exactly the baseline; zero new warnings, zero warnings suppressed**
- `openapi:validate-paths`: **exit 0** — Code 224 / Spec 225 / **Undocumented: 0** / Deprecated: 0 / **Method mismatches: 0**
- (Spec paths 225 = 201 + 24 documented this step; the 1-path code↔spec remainder is the 4 pre-existing, checker-sanctioned `STUB_PATHS` spec entries, unchanged.)

## 4. Source-of-truth determination

The repository treats the **checked-in `openapi/openapi-v1.yaml` as the canonical hand-curated artifact** (its own header: "This spec is hand-curated…"; both generation scripts are broken per the audited roadmap; `openapi:lint` + `openapi:validate-paths` + `openapi:diff` are the enforcement scripts; `STUB_PATHS` in the validator is the only pre-existing, explicitly documented exclusion mechanism). Therefore: **spec-side fixes through the canonical file; zero source/controller changes; no second spec; no checker weakening.**

## 5. The two method mismatches — root cause + resolution (spec-side move, evidence-based)

**Root cause (single):** the `get` operation "Get a connection request by ID" was authored under the **bare path** `/connection-requests` while declaring an `id` **path parameter** that the bare path does not contain. The controller (`connectionRequest.controller.ts:85`) registers `@Get(':id')` — and the mobile client's own endpoint docstring (`salamat_patientApp/src/lib/api/endpoints/connection.ts:8`) states the contract as `GET /connection-requests/{id}`. The list-style `GET /connection-requests` has **no consumer anywhere** (patientApp grep: only `/{id}`; panel: no connection-requests calls at all; backend: none).

**Fix:** the operation was MOVED under the existing `/connection-requests/{id}` key (content preserved; response notes the requester-only empty-body behavior the controller implements: "Do not leak existence"). No code route changed; no route removed (the removed spec entry documented a route that never existed); no alias invented; no compatibility break (all known consumers already call `/{id}`).

## 6. The 24 undocumented paths — classification + action

**Classification: all 24 = genuine documentation omissions of real application APIs** (category 7), except `/auth/dev-login` = real internal/dev-only route documented truthfully as such. None were legacy/dead/duplicates/tooling artifacts; none were excluded via `STUB_PATHS` (that mechanism was left untouched — adding to it would have weakened the gate). Each documented against its controller decorators, guards, query DTOs, body DTOs and real status codes:

| Path(s) | Source verified | Notes |
|---|---|---|
| `/auth/dev-login` (POST) | `auth.controller.ts:37-47` | Documented as DEVELOPMENT-ONLY; 404 (`DEV_LOGIN_DISABLED`) unless `AUTH_DEV_BYPASS=true`; no auth |
| `/auth/phone/request-otp`, `/auth/phone/verify-otp` | `auth.controller.ts:49+`, `request-otp.dto`, `verify-otp.dto` | The OTP auth entry points (AuthRedesign) |
| `/activities/analytics/stats` | `activityAnalytics.controller.ts` (nested `@Controller('activities/analytics')`) | plan_id/from/to required |
| `/activities/catalog` | `activityTemplate.controller.ts` (`@Controller('activities/catalog')`) | q optional; roles incl. admin |
| `/conditions` | `medicalCondition.controller.ts` | q/limit optional |
| `/measurement/analytics/trend` | `measurementAnalytics.controller.ts` | component_key required |
| `/symptoms/analytics/trend` | `symptomAnalytics.controller.ts` | from/to required |
| `/medication/my/plans/schedule-preview` | `medicationPlan.controller.ts:40+`, `PreviewMedicationPlanScheduleDto` | **declares Idempotency-Key** (middleware IS registered for `medication/*`); engine-computed, ≤5 doses |
| `/progress/*` (11 paths) | `progress.controller.ts`, `progress-share-view.controller.ts`, `progress-*-dto.ts` | Persons picker, aggregate (timezone + share_code semantics), months, view-config GET/PUT (+ per-section PUT), export/pdf (409 duplicate-month REAL: `ConflictException` verified at `progress-export.service.ts:159,361`; email required, inline PDF server-opt-in), share-codes GET/POST/redeem/revoke (HEALTH_DATA consent guard on create; SHA-256-only storage; lockout on failures; real @Throttle limits documented as 429s) |
| `/reminders/performance`, `/reminders/streak`, `/reminders/occurrences/{param}` (PATCH) | `reminder.controller.ts:43,57,69`, `update-reminder-occurrence.dto` | Occurrence edit = override_time/override_dose/note |
| `/user/devices` (POST) | `user-device.controller.ts:16+`, `register-device.dto` | device_token ≤255, platform enum ios/android/web |

**Idempotency documentation policy (truthful):** `Idempotency-Key` header is declared ONLY where `IdempotencyMiddleware` is actually registered (`app.module.ts:186-201`: prescriptions/pharmacy/symptoms/routines/notifications/medication/measurement/content → covers exactly one new mutation: schedule-preview). All other new mutations carry an explicit "no idempotency middleware on this route" note — the lint rule's own documented escape hatch (R-LINT-14), NOT a suppression.

## 7. Files changed (every file with its OPS-003 reason)

| File | Why |
|---|---|
| `openapi/openapi-v1.yaml` | (a) moved the misplaced `get` op to `/connection-requests/{id}`; (b) documented the 24 routes (24 path keys / 26 operations, grouped under a marked "OPS-003" section header); (c) added 10 truthful request-body component schemas (`RequestOtpDto`, `VerifyOtpDto`, `RegisterDeviceDto`, `UpdateReminderOccurrenceDto`, `PreviewMedicationPlanScheduleDto`, `ExportProgressPdfDto`, `CreateProgressShareCodeDto`, `RedeemProgressShareCodeDto`, `UpdateProgressViewConfigDto`, `ProgressSectionPatchDto`) with real required/optional/nullable/enum/pattern metadata from the DTOs |
| `src/openapi-contract.foundation.spec.ts` (NEW) | The roadmap-mandated unit test: the spec parses (3.0.x, semver version, >200 paths), **every `$ref` in the whole document resolves locally** (322 refs walked — this caught and now permanently guards the schema-placement failure mode hit during this step), and all 26 new operations exist with the registered methods + declared path parameters; bare `GET /connection-requests` asserted absent |
| `docs/operations/OPS-003-OPENAPI-IMPLEMENTATION-REPORT.md` | This report |

**No source file, controller, DTO, middleware, checker script, or database artifact was changed.**

## 8. Checker quality — no weakening

`openapi-lint.py` and `openapi-validate-paths.py` are byte-identical to baseline (`git diff` = empty for `scripts/`). `STUB_PATHS` untouched. Warning budget: 242 → **242** (one transient +1 was eliminated by using the lint's lowercase `{section_id}` path-parameter naming, not by suppressing anything).

## 9. Tests before/after (exact)

- New unit spec: **3/3 PASS**.
- Repo-wide `npx jest --silent`: baseline 106 suites (92 pass/14 fail) · 714 tests (634/80) → **107 suites (93/14) · 717 tests (637/80)** — the +3 passing tests are the new spec; the 14 failing suites / 80 failing tests are **byte-identical to the OPS-002 baseline** (pre-existing mock-drift population, out of scope). Zero regressions; nothing skipped/deleted/weakened.

## 10. TypeScript before/after

`npx tsc --noEmit` → **21 errors, identical to the OPS-002-improved baseline** (0 in changed files; the yaml+spec changes touch no compiled source types).

## 11. Security / privacy considerations

- No secrets, tokens, hashes, internal paths or sensitive health fields added; the documented request/response surfaces mirror the actual DTOs (PII fields like `email` in export documented as required-by-design with its privacy rationale).
- `/auth/dev-login` documented with its real fail-closed behavior (404 unless explicitly enabled) — documenting a guard is not weakening it; the guard is unchanged.
- Share-code endpoints documented with their real protections (hash-only storage, constant-time compare, lockout, rate limits, HEALTH_DATA consent).
- Error responses documented only where actually produced (400/401/403/404/409/429 via the canonical `components/responses` refs); no blanket status lists.

## 12. Generated-spec handling

None regenerated (the generator is broken per audit and the checked-in yaml is canonical — §4). No parallel spec file introduced. `openapi/openapi-v1.baseline.yaml` untouched.

## 13. Frontend consumer compatibility audit

`GET /connection-requests` (bare): **zero consumers** in `salamat_patientApp` (its endpoint contract docstring explicitly uses `/connection-requests/{id}`), zero in `salamat_panel` (no connection-requests calls), zero backend-internal. The 24 documented routes: spec additions only — no runtime change, therefore no consumer impact.

## 14. Intentional exceptions

None added. (`STUB_PATHS` remains the pre-existing, minimal, documented exception list — untouched this step.)

## 15. Remaining blockers / CONTRACT_UNKNOWN

None for the gate. No product/API semantic question was silently decided; the roadmap row for OPS-004 remains untouched.

## 16. Roadmap ledger

`OPS-003 → DONE` recorded in both canonical documents (`YARA_ROADMAP_OF_BUILDING_PANEL.md` + embedded copy, kept in sync). §E blockers list unchanged (OPS-020 blocker remains open, unrelated).

## 17. Git

Branch `main`; before `f5bec55` (clean); after: 3 files changed (§7), commit message `api(ops-003): OpenAPI gate green — 24 routes documented truthfully, misplaced GET /connection-requests moved to /{id}, 10 request-body schemas, spec-integrity unit test; check exit 0, warnings flat 242, zero regressions`. Push not performed (no token supplied this turn).

## 18. Why OPS-004 was NOT started

This turn authorized exactly one step. OPS-003 passed every required gate; the product-decisions ledger (OPS-004) awaits explicit human approval.
