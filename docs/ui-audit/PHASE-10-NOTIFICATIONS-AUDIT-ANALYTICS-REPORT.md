# PHASE 10 — NOTIFICATIONS / AUDIT / ANALYTICS GLUE — FINAL REPORT

Date: 2026-09-14 · Report in English (repo working language, like PHASE-8/9); chat commentary in Persian. Backend = source of truth; the panel and patientApp are pure consumers.

## §1 — Verdict & executive summary

All three OPS delivered end-to-end with zero new entities, zero new tables, zero new migrations, zero new indexes, zero parallel architecture, zero simulated provider success, zero invented metrics, zero client-side aggregation, and zero hard-coded runtime Persian domain messages left in `src/modules` outside the documented domain-data exclusions.

- **OPS-100 (done earlier this phase, commit `306bdb2` backend / `0151df1` panel):** every notification channel now reports delivery truthfully — EMAIL wired to the repo's ONE real SMTP transport (accept ≠ deliver; no webhook invented), PUSH/SMS fail closed with `PROVIDER_NOT_CONFIGURED`/`NO_ACTIVE_DEVICES`, dispatcher maps UNKNOWN→FAILED, `sent_at` stamped only for SENT/DELIVERED, all production simulation paths removed, truthful admin channel-status surface added.
- **OPS-101 (commit `3c8493e` backend / `58dac8e` patientApp):** all runtime Persian domain messages removed from `src/modules` into the canonical catalog `src/common/i18n/message-catalog.ts` (31 new fa/en keys); 16 DTO validation messages + 24 domain exception messages are now stable codes; the client translation boundary is centralized (patientApp minimal compat implemented; panel needed no change — verified); catalog spec extended to 10 tests; **Persian grep gate: 167 literals, 0 outside documented exclusions**.
- **OPS-102 (commit `ba42717` backend / `46d63da` panel):** `GET /admin/analytics/summary?workspace&from&to` — server-authoritative GROUP BY analytics over the three REAL workspaces (support / pharmacy / content), aggregate-only, with the **mandatory SQL-equality e2e gate green (10/10)**: API == independent SQL SELECT over real Postgres for by-status maps, totals and the dense UTC-day trend. Panel page `/admin/analytics` in the existing shell: truthful loading/empty/error/403, KPI cards only for real server values, minimal SVG trend (no new dependency), Persian RTL + Jalali display via Intl.

**FINAL VERDICT: `PHASE 10 COMPLETE WITH DEFERRED ITEMS`** — the deferred items are exclusively carried PRE-EXISTING debts and environment realities listed in §12; no Phase-10 deliverable is deferred. Trees clean at report time. No push performed; no credential requested.

## §2 — Rules of engagement honored

- CURRENT→UNDERSTAND→DECIDE→IMPLEMENT→VERIFY→REPORT→COMMIT per OPS; commit messages exactly `feat(ops-100): make notification delivery truthful`, `feat(ops-101): centralize backend message codes`, `feat(ops-102): add operations analytics` (+ patientApp `feat(ops-101): translate stable validation codes at the auth error boundary`).
- Zero new notification attempts tables (existing `notification.notification_attempts` reused), zero new analytics tables/storage (SQL GROUP BY over existing tables), zero frontend-only analytics.
- Zero fake provider success: nothing is ACCEPTED when unconfigured; nothing is DELIVERED without a real provider ack; the logging transport (test seam) yields FAILED + `PROVIDER_NOT_CONFIGURED`, asserted in e2e.
- Envelope `{code,status,message,correlation_id,path}` unchanged and backward compatible: DTO codes ride `details.validation_errors` only; the top-level message for DTO validation remains `statusToMessage(400)`.
- No dependency added anywhere (panel trend = inline SVG; Jalali = `Intl.DateTimeFormat('fa-IR')` — both dependency-free).
- `npm run lint` (backend, --fix-bearing) never used as a gate; `npx eslint <files>` used for checks. The one intentional `eslint --fix` sweep was **file-scoped to the files this phase edited** (formatting only; it strictly REDUCED error counts, e.g. `progress-access.service.ts` 5 prettier errors → 0); no rule silenced, no test weakened — one existing support-context assertion pins product copy `داروی #<id>`, which was preserved by making the catalog key parametrized (`notification.medication.redacted_with_id` = `'داروی #{{id}}'`) instead of editing the test.
- DB gate: **0 new migrations/tables/entities/indexes across all three OPS.** Post-phase state: `typeorm_migrations` = 37, 117 tables — identical to phase start (verified after the fresh environment rebuild).
- No Phase 11/12 work, no release work, no auto-push, no tokens requested/stored.

## §3 — Baselines (pre-existing reference)

| Baseline | Value |
|---|---|
| Backend tsc error baseline | **21** (re-verified after EVERY batch of this phase; unchanged) |
| Migrations / tables | **37 / 117** at phase start; identical at phase end |
| Phase-9 heads at phase start | backend `6fc37cf`→`306bdb2` (OPS-100), panel `0151df1` (OPS-100), patientApp `08ee0e3` |
| Panel tests before Phase 10 | 278/278 (after OPS-100) → **283/283** at phase end (+5 analytics page tests) |
| OpenAPI | lint 0 errors / 269 warnings (baseline); validate-paths PASS |
| Backend unit pre-existing fail-set | 3 suites (`symptomLegacyMapping.foundation`, `reminderOccurrence.service.spec`, `symptomPlan.foundation`) — re-proven identical on a clean-HEAD worktree this phase |
| migration-baseline e2e debt | spec expects 15 migrations, chain applies 37 — **PRE-EXISTING**, still failing, still marked |

## §4 — Environment restoration & preflight

- The sandbox was recycled mid-phase (4th occurrence this session): backend/panel `node_modules`, PostgreSQL, Redis and the `salamat_preflight` data directory were wiped. Restored: PostgreSQL 17.11 + Redis installed, role `migrator/migrator` (SUPERUSER) and DB `salamat_preflight` recreated, `npm run migration:run` → **37/37**, `information_schema` count → **117 tables** (byte-identical to the phase-start state), `npm ci` in backend + panel (patientApp's install had been done for its in-phase gate).
- psql verified NOT-NULL-without-default and FK facts before writing the OPS-102 seeds (`chat_conversations.type/status/priority` CHECKs; `content_interaction.user_id/kind` NOT NULL; `refill_requests.patient_id/patient_medication_id` FKs).

## §5 — OPS-100 delivery & gates (notification delivery truth)

Delivered earlier in this phase; final state re-verified after the environment rebuild:

- Providers (all unit+e2e verified): EMAIL = real `progress/mail/smtp-mail.transport.ts` (no second SMTP abstraction); no account email → FAILED/`RECIPIENT_UNAVAILABLE`; transport accepted → `PROVIDER_ACCEPTED` + `provider_message_id` (**never DELIVERED** — `supportsDeliveryConfirmation()=false`, no webhook invented, none claimed); unconfigured → `PROVIDER_NOT_CONFIGURED`; SMTP error → truncated 500-char `SMTP_SEND_FAILED`. PUSH: no active devices → FAILED/`NO_ACTIVE_DEVICES`; devices without provider → FAILED/`PROVIDER_NOT_CONFIGURED` (+`active_devices` detail). SMS: always FAILED/`PROVIDER_NOT_CONFIGURED`. Dispatcher: attempt UNKNOWN→FAILED; notification UNKNOWN/REJECTED/FAILED→failed; `sent_at` only for SENT/DELIVERED.
- Admin surface: `ChannelStatusService` + `GET /admin/notifications/channel-status` (in_app DATABASE-configured; email configured iff `MAIL_TRANSPORT=smtp && SMTP_HOST && MAIL_FROM`; push/sms NONE) and the panel page (`chips فعال/تنظیم نشده`, «پذیرفته‌شده توسط ارائه‌دهنده (تحویل تأیید نشده)», no fake zeros, `toLocaleString('fa-IR')`).
- Gates: notification+support-notification jest **39/39**; build exit 0; tsc 21; e2e `notification-delivery-truth` **6/6 re-run green on the rebuilt DB**; panel page tests 4/4; panel full suite (at its commit) 278/278; panel build exit 0; openapi snapshot synced (`cp salamat_backend/openapi/openapi-v1.yaml salamat_panel/openapi/`).

## §6 — OPS-101 delivery & gates (centralized message codes + catalog)

- **Catalog** = `src/common/i18n/message-catalog.ts` (no new i18n system). Added 31 fa/en keys: notification copy (reminder subject/body, push subject/body, redaction word, refill status subject/body/labels, support default subjects, symptom plan title, verification approve/reject subject/body, pharmacy invite-accepted, staff invite mail/welcome, member invite mail/notification, share notes ×2, pharmacy staff invite subject/body, medication redacted-with-id) + `common.fallback.user|patient`. New exports: `ALL_MESSAGE_KEYS` (derived from the fa block — never a hand-list) and `MESSAGE_CODES` (31 stable codes: 16 DTO + 10 SHARE/EXPORT + 5 ANALYTICS).
- **DTO validation → codes (16):** AUTH.PHONE_REQUIRED, AUTH.PHONE_E164_FORMAT, AUTH.PASSWORD_REQUIRED/MIN_LENGTH/UPPERCASE/LOWERCASE/DIGIT/SPECIAL, AUTH.REFRESH_TOKEN_REQUIRED, AUTH.VERIFY_TOKEN_REQUIRED, AUTH.ROLE_NOT_ALLOWED, AUTH.STATUS_NOT_ALLOWED, ORGANIZATION.KIND_NOT_ALLOWED/NAME_REQUIRED/ROLE_REQUIRED, PHARMACY.INVITE_EMAIL_INVALID. They surface ONLY inside `details.validation_errors` (plain strings) — top-level envelope message unchanged (backward compatible; e2e-asserted in OPS-102 spec tests 6–7).
- **Domain exceptions → codes (24):** SHARE.CODE_INVALID/MALFORMED/EXPIRED/REVOKED/EXHAUSTED/LOCKED/RECIPIENT_MISMATCH/SCOPE_DENIED, EXPORT.MONTH_ALREADY_IN_PROGRESS/FUTURE_MONTH_FORBIDDEN (+ the 5 ANALYTICS codes of §7). The envelope `code` field of share endpoints was already machine (`SHARE_CODE_*`) and is untouched; the `message` field now carries the stable code.
- **Wired consumers:** notificationCreator (neutral defaults + redaction), medicationReminder.listener (push copy), refillManagement (FA_STATUS + subject + body via `{{from}}/{{to}}`), support-customer-context (`دارو` fallbacks + `داروی #{{id}}`), support-ticket-mutations (default subject), symptomPlan (title), adminVerification (subject/body via `{{name}}/{{note}}`), pharmacyStaff (invite mail via `{{org}}/{{token}}`, accepted-notify via `{{email}}`), admin-users (staff invite mail `{{role}}`, welcome notify), organization (member mail/notification `{{role}}/{{org}}`), connectionRequest (`کاربر`→`common.fallback.user`), progress-access + progress-share-code (`بیمار`→`common.fallback.patient`).
- **Docs/contract literals de-Persianized** (not runtime UI): notification-preferences ApiProperty descriptions, progress-share relationship `example`, medication dose examples/validation notes.
- **Client boundary:** patientApp `authErrors.ts` gained `translateValidationMessage` (code→Persian map; unknown code-shaped strings NEVER render raw → generic copy; non-code strings pass through) — the MINIMAL compat required because `LoginScreen` renders field messages raw. `authErrors.test.ts` **10/10** (2 new tests: code translation + unknown-code fallback). Panel: verified NO admin surface renders `details.validation_errors` (grep over `src/pages`, `src/components`); error handling is translate-by-`error_code` (PharmacyStaffPage.describeError) which already works — **zero panel changes needed for OPS-101**.
- **Catalog spec (10/10):** every key in every language non-empty and placeholder-free; source-level no-duplicate-keys + fa/en parity against `ALL_MESSAGE_KEYS`; unique well-shaped `MESSAGE_CODES`; emitted-code spot checks; placeholder rendering with/without params; unknown key throws deterministically.
- **Persian grep gate (exact):** Python scanner over `src/modules/**.ts` excluding `*.spec.ts`, stripping comments, scanning ALL string literals (`'`, `"`, backtick) for `[\u0600-\u06FF]`. **FINAL RESULT: 167 literals in 13 files, 0 outside the documented exclusions.** Exclusions (domain display data, documented, not runtime framework messages): `progress/pdf/*` + `progress-export.service.ts` (Persian PDF document content, 33), `progress/utils/*` (chart/jalali/labels display data, 43), `progress-*-aggregation.service.ts` (aggregate display labels, 74), `consent.policy.ts` (policy display text, 8), `accountErase.service.ts` + `erase-account-data.dto.ts` (erase-scope labels the client renders verbatim + the typed confirmation phrase, 9).

## §7 — OPS-102 delivery & gates (operations analytics)

- **Endpoint:** `GET /admin/analytics/summary?workspace=support|pharmacy|content&from&to` (`@Controller('admin/analytics')`, `JwtAccessGuard + PermissionGuard`, `@Permissions('admin.overview.read')` — reuse of the ALREADY SEEDED permission; same audience, same aggregate-only sensitivity class; **no new permission, no migration**). `workspace` required (DTO `@IsIn`, code `ANALYTICS.WORKSPACE_NOT_ALLOWED`); from/to optional ISO-8601 (default to=now, from=now−30d — identical semantics to `/admin/overview`), inclusive both ends; service enforces from≤to (`ANALYTICS.RANGE_ORDER_INVALID`) and a hard **366-day** maximum (`ANALYTICS.RANGE_TOO_LONG`).
- **Response (aggregate-only):** `{workspace, range{from,to}, total, by_status[{key,count}], trend[{day,count}]}`. `by_status` lists only REAL values found in range (support ticket status / refill status / interaction kind); no zero-filled status inventory, no invented metric. `trend` is the server-completed dense UTC-day series (documented formula: GROUP BY count per day, 0 where the aggregate has no row — a zero-event day IS zero; completion of the aggregate, not fabrication).
- **Module:** `src/modules/admin-analytics/` (dto/service/controller/module) reusing existing entities `ChatConversation`, `RefillRequest`, `ContentInteraction`; wired in `app.module.ts`. No cache (mirrors the documented AdminOverviewService rationale: a cached summary would make the SQL-equality contract racy; a stale path is a silent fallback).
- **Content reuse:** engagement = `SUM(content_interaction.count)` per kind/day — the SAME source and unit the existing per-article summary (`summaryForArticle`) reads; no second counter, no double-counting.
- **SQL-equality e2e gate (MANDATORY — green 10/10, `test/admin-analytics.e2e-spec.ts`):** for each workspace the API response equals an INDEPENDENT SQL SELECT over real Postgres (by-key map equality, total, every trend point == `TO_CHAR(...)` day count), plus: RUN-tagged seeds provably inside aggregates; 403 `PERMISSION_DENIED` for non-admin; 401 unauthenticated; DTO codes in `details.validation_errors` (workspace/from); stable codes 400 for order/length violations; response string contains no identifying column.
- **Unit spec 6/6:** raw-string→number mapping, dense zero-fill, content SUM semantics + builder-usage proof (GROUP BY in SQL), stable-code rejections, aggregate-only response keys.
- **OpenAPI:** hand-added `/admin/analytics/summary` in the established hand-maintained spec (see §10 deviation), `openapi:lint` 0 errors / 269 warnings (baseline), `openapi:validate-paths` PASS ("All code paths are documented"); panel snapshot re-synced BEFORE the panel suite (apiContract green).
- **Panel `/admin/analytics`:** route in the existing shell (`RequireRole admin` + `RequirePermission admin.overview.read` — navigation UX only) + sidebar «تحلیل عملیات» (BarChartIcon) + breadcrumb label via SEGMENT_LABELS. Workspace + range selects (۷/۳۰/۹۰ روز); KPI cards ONLY for server `by_status` rows (Persian domain labels, `toLocaleString('fa-IR')`); minimal SVG bar trend with Jalali `<title>` tooltips (dayjs-free, dep-free); truthful loading skeletons / 403-as-permission-fact (no retry affordance) / error+retry / explicit empty state («هیچ رویدادی ثبت نشده است» — no fake chart, no fake zeros); note that days are UTC-bucketed; React Query only, stable memoized query key; no client-side aggregation anywhere.

## §8 — Exact SQL behind every metric (verifiability)

All metrics are these literal aggregates (params `from`/`to` timestamptz, inclusive):

| Workspace | by_status | trend (per UTC day) |
|---|---|---|
| support | `SELECT status, COUNT(*) FROM communication.chat_conversations WHERE type='support_ticket' AND created_at >= :from AND created_at <= :to GROUP BY status` | same WHERE, `COUNT(*)` grouped by `TO_CHAR(created_at AT TIME ZONE 'UTC','YYYY-MM-DD')` |
| pharmacy | `SELECT status, COUNT(*) FROM pharmacy.refill_requests WHERE created_at >= :from AND created_at <= :to GROUP BY status` | same WHERE, `COUNT(*)` per UTC day of `created_at` |
| content | `SELECT kind, SUM(count) FROM content.content_interaction WHERE occurred_at >= :from AND occurred_at <= :to GROUP BY kind` | same WHERE, `SUM(count)` per UTC day of `occurred_at` |

`total` = SUM(by_status counts). `range.from/to` = the resolved absolute timestamps (ISO). No other column is selected; no JOIN is needed for the aggregate; two statements per request (bounded fan-out of 2 — not N+1); existing indexes on the filtered columns serve the scans (no new index was added; none required at current data volumes).

## §9 — Role × surface matrix & authz proof

| Surface | Gate (server) | Proven by |
|---|---|---|
| `GET /admin/analytics/summary` | JWT + `admin.overview.read` permission (seeded to `admin` by migration 1791000000000) | e2e: admin 200; patient 403 `PERMISSION_DENIED`; anonymous 401 |
| `GET /admin/notifications/channel-status` | JWT + permission (OPS-100) | e2e truth + 403 (re-run green) |
| Panel `/admin/analytics` route | `RequireRole admin` + `RequirePermission` (UX only) | router; server remains authoritative |
| patientApp validation codes | unchanged endpoints | authErrors 10/10 |

FE permission checks remain navigation UX only; no server code was weakened; fail-closed preserved.

## §10 — Contract fidelity, OpenAPI & deviations (all closed/documented)

- Envelope backward compatible (§2/§6); no status semantics changed anywhere.
- `openapi:generate` is broken PRE-EXISTING (package.json points at nonexistent `src/openapi-minimal.module.ts`; `scripts/build-openapi-spec.ts` carries a baseline tsc error) — the spec has been hand-maintained in prior phases and was hand-extended here in the same format; lint + validate-paths both PASS, and the panel apiContract test (which parses the synced snapshot) is green.
- Documented deviations: (1) `SHARE.SCOPE_DENIED` unified into the `message` field where two places previously used divergent text (envelope `code` `SHARE_SCOPE_DENIED` unchanged); (2) analytics reuses `admin.overview.read` instead of minting a new permission (documented in the controller); (3) `notification.medication.redacted_with_id` added so the pre-existing product-copy assertion stays green unmodified; (4) panel date range uses preset ranges (repo convention from AdminOverviewPage) with Jalali display of the resolved window; (5) OPS-101 produced no panel commit because no panel code consumes `details.validation_errors` (verified, not assumed).

## §11 — Test inventories (exact final numbers)

| Gate | Result |
|---|---|
| Backend tsc (`--noEmit`) | **21 errors** = baseline, re-verified after every batch |
| Backend build (`nest build`) | exit 0 (at every OPS commit) |
| Catalog + support suites | 130/130 |
| Wide OPS-101 targeted run (12 module paths) | 391 passed / 3 failed / 3 skipped — the 3 = PRE-EXISTING set, proven identical on a clean-HEAD worktree |
| admin-analytics + admin-overview + notification + support + i18n | 169/169 |
| OPS-100 notification unit gate | 39/39 (at its commit) |
| **Full e2e suite (rebuilt DB, runInBand)** | **14/15 suites PASS; 157/160 tests** — the only failures are migration-baseline (3) = PRE-EXISTING 15-vs-37/42 debt; OPS-100 e2e 6/6, OPS-102 e2e 10/10 |
| Panel AdminNotificationsPage / AdminAnalyticsPage | 4/4 / 5/5 |
| Panel full suite | **283/283** (42 suites) |
| Panel eslint (all touched files) | 0 errors |
| Panel build | exit 0 (stylis-plugin-rtl source-map warning = pre-existing) |
| patientApp authErrors | 10/10 (2 new) |
| Backend eslint (touched files) | 0 new errors; remaining 2 in `symptomPlan.service.ts` (unused `ConflictException`, `restrict-template-expressions` on `never`) proven pre-existing at HEAD |
| OpenAPI | lint 0 errors / 269 warnings (baseline); validate-paths PASS |

## §12 — Known risks, carried debts & deferred items

PRE-EXISTING (carried, marked; none introduced by Phase 10):
- migration-baseline e2e stale (expects 15; chain = 37 applied of 42 files) — 3 failing tests.
- Backend unit fail-set (3 suites, worktree-proven identical at HEAD) + full-backend-lint debt (file-scoped eslint used as the gate).
- `openapi:generate` script broken (see §10); stylis source-map build warning (panel).

Phase-10 environment realities (truthful by design, not defects):
- No real push/SMS provider and no SMTP account exist in this environment: channels report `PROVIDER_NOT_CONFIGURED` and attempts FAIL — that IS the product contract until real integrations land; `DELIVERED` remains unreachable until a real provider ack/webhook exists (none invented).
- patientApp translation map covers the auth surface only (the sole surface allowed); other patientApp surfaces were not touched.

Deferred within OPS-101 (documented exclusions, §6): PDF/export Persian document content, aggregation/chart/jalali display labels, consent policy text, erase-scope labels + typed confirmation phrase — all domain display data, not framework messages.

## §13 — Commits, heads & phase boundary — STOP

| Repo | Head | Tree |
|---|---|---|
| salamat_backend | `ba42717` `feat(ops-102): add operations analytics` (→ `3c8493e` ops-101 → `306bdb2` ops-100) | clean |
| salamat_panel | `46d63da` `feat(ops-102): add operations analytics` (→ `0151df1` ops-100) | clean |
| salamat_patientApp | `58dac8e` `feat(ops-101): translate stable validation codes at the auth error boundary` | clean |

Nothing pushed (Phase 10 forbids auto-push); no token requested, none stored. Legacy repairs: none required this phase (no legacy e2e broke).

**FINAL VERDICT: `PHASE 10 COMPLETE WITH DEFERRED ITEMS`**

**STOP — no Phase 11 work, no release work, no push. Awaiting explicit user instruction.**
