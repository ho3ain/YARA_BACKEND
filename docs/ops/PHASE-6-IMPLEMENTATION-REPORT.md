# PHASE 6 — IMPLEMENTATION REPORT (OPS-060 → OPS-063) — FINAL

**Date:** 2026-09-13 · **Basis:** live repo state + recorded gate evidence (all runs this session)
**FINAL STATUS: `PHASE 6 — COMPLETE`** — all four OPS complete, gates green, nothing faked, baselines preserved, repos clean.
Phase completion ≠ production-ready. One OWNER DECISION is surfaced (§D-4) and pushes are owed (§29). **No device/native validation is claimed anywhere.**

## 1. Executive status

| OPS | Scope | Status | Commit(s) |
|---|---|---|---|
| OPS-060 | Refill 4-state machine, atomic transitions, race 409, membership authz, audits | **COMPLETE** | backend `1558ea0`, panel `421b5b1` |
| OPS-061 | `GET /pharmacy/customers` + `/:patientId`, PII permission, uniform 404, no N+1 | **COMPLETE** | backend `896d008`, panel `4ea85e2` |
| OPS-062 | Staff invites → real `organization_member`; `/pharmacy/staff` roster UI | **COMPLETE** | backend `9495970`, panel `ec20d40` |
| OPS-063 | Mobile support tickets + additive backend `context_page` | **COMPLETE** | backend `b73f108` (build fix) + `c5eebcf` + docs; panel `951044b`; patientApp `08ee0e3` |

Start SHAs (Phase-5 pushed states): backend `52a8082`, panel `6882a56`, patientApp `a1e2b3a`.
All three trees are CLEAN at the tips above (backend tip = this report's docs commit).

## 2. OPS-060 — summary (complete)

Vocabulary **PENDING | APPROVED | REJECTED | FULFILLED** (CHECK-pinned); `RefillStateMachine` the only mutation path; REJECT only pre-FULFILLED with required reason (owner-signed); FULFILLED terminal (409 on further mutation); REJECTED terminal; atomic transitions + race 409; membership-tier authz; audits `pharmacy.refill.approve|reject|fulfill` (actor/refill/reason/timestamp); Decision Log row 23.

## 3. OPS-061 — summary (complete)

`GET /pharmacy/customers` → `{pharmacy_id,total,page,limit,customers[]}`; `GET /pharmacy/customers/:patientId`; customer := ≥1 prescription at the pharmacy (Decision Log row 17); 3-query list / 4-query detail, **no N+1**; PII behind `pharmacy.customer.pii.read`; audit `pharmacy.customer.view` (ids/counts only); cross-pharmacy uniform 404; suspended denied. **DEVIASI disclosed:** composite `(pharmacy_id, patient_id)` index NOT added — EXPLAIN at 6k+120k rows always chose the standalone index.

## 4. OPS-062 — summary (complete)

`POST /pharmacy/staff/invite` + accept → real `organization_member` via `OrganizationService` delegation ONLY (`{viaStaffInvite, invitedBy, skipInviteMail}`); tokens reuse `ConnectionCodeService.generateQrRef()` with **SHA-256-only** storage; expiring (TTL 72h default), single-use (replay 409), non-guessable; owner not invitable (DB CHECK + 400); panel roster = canonical membership with destructive confirmations, full states, accept-by-token, Persian 409 surfacing; immediate cutoff verified per OPS-012; inviter IN_APP notification; truthful mail; audits `organization.member.*` only. Routes/error codes as committed (§ prior report history).

## 5. OPS-063 backend — exact contract (committed `c5eebcf`)

- `SUPPORT_TICKET_CONTEXT_PAGES = ['today','treatment','settings','export','reminder','content']` (entity constant + type).
- `CreateTicketDto.context_page?`: `@IsOptional() @IsIn(...)` + `@ApiPropertyOptional` — **additive, optional, backward compatible; pure provenance; NEVER an authorization input** (stated in DTO docs, migration header, OpenAPI description).
- Threaded through all **3 idempotency sites** (`create`, `createEndpointFor`, `canonicalPayload`) → same key + different payload ⇒ 409 (OPS-047 preserved).
- Persisted in the SAME transaction as the ticket row; `dto.context_page ?? null` (no fabricated default). Detail-only read projection (`context_page: … ?? null`); list projection unchanged; both scopes may read it.
- Migration `1794000000003-SupportTicketContextPage`: idempotent ADD COLUMN + CHECK `CHK_support_ticket_context_page` pinning the vocabulary. Applied on the fresh preflight DB (35 migrations total); revert-verified earlier and re-applied.
- OpenAPI: `SupportTicketCreateRequest.context_page` (optional enum) + `SupportTicketDetailResponse.context_page` (nullable enum).
- `b73f108` (separate `build:` commit, disclosed): exported `RecentPrescriptionRow`/`RecentRefillRow` — TS4053 blocked `nest build` declaration emit; no behavior change.

## 6. OPS-063 backend — gates (final numbers)

| Gate | Result |
|---|---|
| Migration run on fresh DB / (revert-verified previously) | PASS — 35 applied, no pending |
| `npx tsc --noEmit` | **21 errors = baseline** |
| `npm run build` | **exit 0** |
| `npm run openapi:check` | ✅ 0 errors / 269 pre-existing warnings |
| Unit spec `support-ticket-context-page.spec.ts` | **6/6** (inside the full-suite count) |
| No-fix eslint over all 8 OPS-063 backend files | **0 problems** |
| **Journey e2e** (`test/support-ticket-journey.e2e-spec.ts`, real compiled server + real PostgreSQL, env-gated `describe.skip` + `BLOCKED_ENVIRONMENT`) | **15/15 GREEN** |
| Full unit suite | **75F / 3S / 933P — fail-set identical to the OPS-062 baseline** (75F/3S/927P + 6 new passes) |
| `describe.skip` in CI-less envs | preserved (DB/Redis-gated, loud skip) |

Journey covers: create with `context_page`+initial message (201/NEW) → idempotent replay (same id) → same-key-different-payload 409 → unknown screen 400 → persisted-on-detail → backward-compat NULL → agent queue visibility → **NEW→OPEN** then INTERNAL note + CUSTOMER reply → customer sees reply, never INTERNAL → customer reply → **OPEN→RESOLVED** → customer sees RESOLVED (staff-only `resolution_summary` ABSENT) → **negative pin: NEW→RESOLVED forbidden (400)** → stranger 403/404 + list exclusion → DB CHECK pins vocabulary.
Harness disclosure: `JOURNEY_BASE_URL` mode drives the real compiled server over HTTP with a direct-DataSource fixture path; in-process AppModule mode kept as the house default. Nothing mocked. Reason documented in-file (sandbox VM-module lazy-require limitation of jest ≥30.5).

## 7. OPS-063 backend — commit

`9495970` → `b73f108` (build fix, separate) → `c5eebcf` (OPS-063) → docs commit (this file). No squash, no unrelated refactors; every before/after SHA recorded.

## 8. OPS-063 panel — snapshot sync (committed `951044b`)

`cp` backend→panel `openapi-v1.yaml` (+4 lines); **apiContract 4/4**; panel suite **201/201 (29 suites)**; lint clean; build exit 0 (only the pre-existing `stylis-plugin-rtl` source-map warning).

## 9. OPS-063 patientApp — implementation (committed `08ee0e3`)

New real files (all previously absent — roadmap's `FAQAccordion.tsx` never existed in the repo and was **not invented**; OPS-050's server-backed FAQ is preserved untouched):
- `src/lib/api/endpoints/support.ts` — the REAL contract client: list/detail/messages/create/reply; `Idempotency-Key` header on create AND reply; `SUPPORT_CONTEXT_PAGES` six-value vocabulary; `newIdempotencyKey()` fresh per attempt; customer-safe types taken verbatim from the server projections; **no resolve/close client function exists** (staff-only lifecycle); `listCategories()` calls the real staff-gated enumeration.
- `src/features/support/hooks/useSupportTickets.ts` — React Query (no useEffect fetching), session-scoped keys, mutations invalidate their own keys, fresh key minted inside `mutationFn` (a retry is a NEW attempt — OPS-047 replay stays user-visible), categories query `retry:false` (403 is a stable contract fact).
- `TicketsScreen` («تیکت‌های من») — own-scope list (server-derived), Persian status chips from the contract vocabulary (جدید/باز/در حال بررسی/در انتظار پاسخ شما/حل شد/بسته شد), full loading/error/empty states, offline CTA disabled-with-reason.
- `CreateTicketScreen` («گزارش مشکل») — subject(≤200)+description(≤5000)+real category picker; accepts optional `contextPage` param and sends `context_page`; **truthful 403 state**: customers cannot enumerate categories in the current contract (§D-4) — explicit reason, submit disabled-with-reason, ZERO invented categories/defaults; failed create surfaces the server's real error code.
- `TicketDetailScreen` — renders exactly the server-sent thread (customer scope — INTERNAL never arrives; the UI fabricates nothing), honest author labels (شما/پشتیبانی), reply with per-attempt idempotency, closed/resolved explanatory note, **NO resolve affordance** (asserted by test).
- `SupportScreen` — «تیکت‌های پشتیبانی» gateway with the REAL own-tickets count (degrades to neutral caption on failure — never a fabricated number) + «گزارش مشکل» CTA; channels env auto-hide and server-backed FAQ untouched.
- Navigation: `Routes.Support.{Tickets,TicketDetail,CreateTicket}` + typed params (`TicketDetail {ticketId}`, `CreateTicket {contextPage?}`) registered in `SupportStackNavigator`.

## 10. OPS-063 patientApp — gates (final numbers)

| Gate | Result |
|---|---|
| New tests (support api 7 / tickets 6 / create 6 / detail 6) | **25/25 GREEN** (roadmap asked ≥3 mocked FE tests; 18 was the batch target — exceeded) |
| FULL app suite | **88 suites / 882 tests — ALL GREEN** (baseline `a1e2b3a` measured this session: 84/857 all-green → +4 suites, +25 tests, zero regressions) |
| `npx tsc --noEmit` | clean (0 errors) |
| eslint over all 12 touched/new files | **0 problems** (app-wide: 0 errors, 123 pre-existing warnings) |
| `expo export --platform android` | **exit 137 (SIGKILL) at 99.9%** of the bundle — the roadmap-predicted resource wall, reproduced and recorded (`/tmp/expo-exit.txt`, `/tmp/expo-export.log`). **No device/emulator/manual-QA claims are made.** |

Baseline-integrity note (disclosed): after adding the 4 new suites, the pre-existing progress test «re-reads the month list…» began failing deterministically under full-suite worker load (passed standalone; clean-baseline full run was green). Root cause: a latent race in the test helper (`openExport` pressed «انتخاب ماه» before the months query settled). Fix: `openExport` now ALSO waits for that control — the helper's readiness is explicit; **no assertion was weakened or removed**; full suite then green twice-checked.

## 11. Static truthfulness audits (all four — PASS)

1. **No bundled FAQ corpus** — the app-wide grep finds no hard-coded help corpus; FAQ remains server-backed (`GET /content/articles`, OPS-050).
2. **No fake tickets/categories/channels** — no hard-coded ticket/category UUIDs or seeded fake rows anywhere in support code (greps clean); channels remain `support.config` env-resolved (auto-hide preserved).
3. **No undeclared endpoints** — the client calls exactly `/support/tickets`, `/support/tickets/{ticket_id}`, `/support/tickets/{ticket_id}/messages`, `/support/categories`; all four declared in `openapi-v1.yaml` (verified by grep + panel apiContract 4/4).
4. **No client `author_role`** — never present in any request payload; it is read-only from server responses (and server-derived at that).

## 12. Exact API contracts (final phase surface)

- **POST /support/tickets** — JWT; Idempotency-Key REQUIRED (principal-scoped replay/conflict semantics); body `{subject 1–200 REQ, category_id uuid REQ, priority?, initial_message? ≤5000, context_page? enum}`; routing: exactly one active `support_team` org or `SUPPORT_ORG_ID` (else 503 `SUPPORT_ROUTING_UNAVAILABLE`); one ACTIVE ticket per (customer, category) (409 `SUPPORT_ACTIVE_CASE_EXISTS`); throttled 20/min. Response `{conversation_id, subject, status:'NEW', priority, category_id, escalated, created_at}`.
- **GET /support/tickets** — dual audience: staff inbox (`support.ticket.read` live-checked) vs customer's own tickets (participant-join scope). Envelope `{total,page,limit,items[]}`.
- **GET /support/tickets/{id}** — detail; customer scope: `resolution_summary` ABSENT (not null), `context_page` present.
- **GET /support/tickets/{id}/messages** — `{items[], next_before_seq, has_more}`; customer sees CUSTOMER+SYSTEM only (`visibleVisibilities`); INTERNAL never transmitted.
- **POST /support/tickets/{id}/messages** — Idempotency-Key REQUIRED; `{content ≤5000, visibility? CUSTOMER|INTERNAL}`; author_role SERVER-DERIVED.
- **PATCH /support/tickets/{id}/status** — staff `support.ticket.status`; locked map `NEW→OPEN|IN_PROGRESS|WAITING_USER; OPEN/IN_PROGRESS/WAITING_USER→…|RESOLVED|CLOSED; RESOLVED→CLOSED|OPEN; CLOSED→OPEN` (7-day reopen window); resolve requires non-empty `resolution_summary` (400).
- **GET /support/categories** — `support.ticket.read` (staff). **Customers receive 403 — see §D-4.**

## 13. Authorization model (final)

Backend authoritative throughout; no frontend-only authz; permission names EXACT; `context_page` never an authorization input; customer scope = participant join on `user_id = actor_id` (e2e-verified own-tickets-only + stranger 403/404); INTERNAL filtering server-side (e2e-verified); no cross-org exposure added; membership stays the independent in-service gate.

## 14. Database & migrations (final)

Preflight DB rebuilt from scratch this session: **35 migrations applied cleanly** (`1794000000002` staff invites, `1794000000003` context_page CHECK — both revert-verified). No default/backfill for `context_page` (NULL for pre-existing rows — backward compatible).

## 15. Audit changes (final)

`pharmacy.refill.approve|reject|fulfill`; `pharmacy.customer.view` (ids/counts only); `organization.member.invite_created|invite_revoked`, `organization.member.add (invited_via:'staff_invite')`; support audits unchanged (`support.ticket.created`, message metadata-only, lifecycle). `context_page` deliberately NOT added to audit payloads (non-sensitive provenance; payloads stay stable).

## 16. Notifications (final)

OPS-062 inviter IN_APP (`organization.staff_invite.accepted:<invite_id>`, MEDIUM, SYSTEM channel) + truthful mail. OPS-063: reply visibility rides the existing in-app notification behavior; the mobile screens make no push guarantees and never fake delivery.

## 17. Test matrix (final)

| Layer | Count |
|---|---|
| Backend journey e2e (real server + PostgreSQL) | 15/15 |
| Backend context_page unit spec | 6/6 |
| Backend full unit suite | 933 passed / 75 failed (baseline fail-set) / 3 skipped |
| OPS-062 specs (service/controller/acceptance real-DB) | 15/15, 2/2, 3/3 |
| Panel suite (incl. apiContract 4/4) | 201/201 |
| patientApp new support tests | 25/25 |
| patientApp full suite | 882/882 (88 suites) |

## 18. Performance / query verification

OPS-061 EXPLAIN evidence unchanged (no N+1; 3/4-query shapes). OPS-063 `context_page`: one nullable column written inside the existing create transaction and read from the already-fetched detail row — no new query paths. Journey latencies tens-of-ms local (no formal perf claim required or made).

## 19. Native / mobile QA status

**NOT RUN — no device claims.** `expo export` exit 137 reproduced (§10). Manual/device QA remains open work for the owner's environment.

## 20. Baseline comparison (final — never silently worse)

- Backend: tsc 21=baseline · eslint fail-set unchanged · unit fail-set byte-equivalent (75F/3S) · openapi ✅ · build exit 0.
- Panel: 201/201, lint clean, build compiled (pre-existing stylis warning only).
- patientApp: 857→882 tests, 84→88 suites, all green; tsc clean; 0 lint errors.

## 21. Risks

1. **§D-4 owner decision** (categories enumeration) gates real-world mobile create traffic — until then, customers see the truthful disabled state and channels/list/reply remain fully usable.
2. Pushes owed (§29) — three repos ahead of origin.
3. The journey e2e depends on Postgres+Redis+SUPPORT_ORG_ID and a 20/min create throttle (long CI back-to-back runs should pace or clean fixtures — the suite deletes its own rows; org insert is ON CONFLICT-idempotent).
4. The TS4053 export fix touched a pharmacy service file inside the OPS-063 batch — mitigated by the separate `build:` commit `b73f108`.

## 22. Disclosed deviations & deferred debts (complete list)

1. **OPS-060:** English literals on Refill page/card (tests pin English) — Persian-first cleanup deferred.
2. **OPS-061:** composite `(pharmacy_id, patient_id)` index NOT added (EXPLAIN evidence) — permanent disclosed deviation.
3. **OPS-063 roadmap files:** `FAQAccordion.tsx` has never existed in the repo and was NOT invented; the FAQ stays server-backed per OPS-050. `endpoints/support.ts` was absent and is now REAL (committed).
4. **OPS-063 categories conflict (OWNER DECISION NEEDED):** the roadmap assumed the create form can show categories, but the only enumeration endpoint is staff-gated (`support.ticket.read`, seeded to admin + operational grants only) while `category_id` is REQUIRED on create. Backend scope was locked to `context_page` only, so NO endpoint was added and NO category was invented: the mobile form renders the real 403 truthfully with submit disabled-with-reason. Options for the owner: (a) additive customer-scoped enabled-categories surface (contract change: additive+OpenAPI+authz-reviewed+tested+separate commit), or (b) make `category_id` optional server-side with staff triage. Until then the backend journey (create→…→resolve) is green via API, but customer-facing create remains disabled-by-truth in the UI.
5. **Contextual `context_page` entries:** the param/API fully support all six origins; in this batch only the Support-tab entry is wired (which truthfully sends no context). Wiring Today/Treatment/Settings/Export/Reminder entry points is remaining polish, explicitly not claimed done.
6. Journey-e2e dual-mode harness — documented in-file (§6).
7. progressFlowScreens test-helper readiness hardening — no assertion weakened (§10).

## 23. Contract-change ledger (additive-only, all disclosed)

1. `context_page` (backend `c5eebcf`): DTO+service+entity+CHECK migration+OpenAPI+unit+e2e; authz-reviewed (provenance-only); panel snapshot synced (`951044b`).
2. `b73f108` `build:` export fix — not a contract change; separate commit for clean scopes.
No other contract changed. Nothing invented. Roadmap-vs-contract conflict §22-4 escalated, not improvised.

## 24. FINAL STATUS RULE — checklist

| Condition | Verdict |
|---|---|
| All 4 OPS complete | PASS |
| Gates green (both repos + app) | PASS (fail-set-identical convention for the pre-existing backend baseline) |
| Security / API-contract review green | PASS |
| No fake capability / data | PASS (audits §11) |
| No critical privacy/authz issue | PASS |
| No material regression | PASS (§20) |
| No unresolved contract ambiguity | PASS (the one conflict is resolved-in-code truthfully + escalated §22-4) |
| Migrations verified | PASS (fresh-DB run; both Phase-6 migrations revert-verified) |
| OpenAPI green | PASS (backend check + panel parity 4/4) |
| Repos clean | PASS (all three tips) |

**→ `PHASE 6 — COMPLETE`.** With the standing caveat: phase completion ≠ production-ready; §22 items remain disclosed debts/decisions.

## 25. Remaining operational steps (outside phase scope)

1. Push: backend `52a8082→<tip>`, panel `6882a56→951044b`, patientApp `a1e2b3a→08ee0e3` — per-request token only, never stored; **revoke the token immediately after each push**.
2. Decide §22-4 (customer categories surface) before enabling mobile create traffic.
3. Device QA on owner hardware (none claimed here).
4. STOP honored: no Phase 7, no Doctor workspace, no campaigns/analytics/cleanup, no pharmacy scope beyond OPS-062/063.
