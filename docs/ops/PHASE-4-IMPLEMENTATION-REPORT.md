# PHASE 4 — IMPLEMENTATION REPORT (OPS-044 → OPS-047)

Scope discipline: ONLY OPS-044, OPS-045, OPS-046, OPS-047 were implemented, strictly in
order, one independent commit each. No Phase-5 work, no unrelated legacy fixes, no
parallel architectures. Evidence-first: every claim below was verified in this repo at
the hashes listed in §2.

---

## 1. Executive Summary

Phase 4 delivers the SUPPORT domain's operational layer on the OPS-040/041/042/043
foundation: truthful in-app support notifications (OPS-044), a minimum-necessary
customer-context projection with per-access audit (OPS-045), the message write surface
with per-actor read state (OPS-046), and strict principal-scoped idempotency +
throttling with attachments formally DEFERRED (OPS-047). All four OPS gates are green
against the untouched pre-existing baseline. **PHASE 4 — READY** (definition in §19).

---

## 2. Commit Hashes (independent, in order)

| OPS | Commit | Title |
|---|---|---|
| OPS-044 | `564f75a` | feat(ops-044): support notifications (SUPPORT type, 6 events, in_app only) |
| OPS-045 | `62364e5` | feat(ops-045): customer context endpoint (account/product_state/care_summary) |
| OPS-046 | `a7eddbc` | feat(ops-046): ticket messages (post/edit/soft-delete) + per-actor read state |
| OPS-047 | `816ef78` | feat(ops-047): strict principal-scoped idempotency + throttling; attachments DEFERRED |

Prior chain: OPS-040 `4695753` → OPS-041 `f27a32e` → OPS-042 `ccfb445` → OPS-043
`00a371d`. All pushed to `github.com/ho3ain/salamat_backend` (main @ `816ef78`).

**Deviation disclosure (commit convention):** the roadmap prescribes `OPS-0NN: <title>`;
this repo's established convention is `feat(ops-NNN): <title>` (used for OPS-040…043
before Phase 4 and kept for 044…047). The exact OPS phrase + title are preserved inside
every message. Disclosed per directive, not silently merged.

---

## 3. What Each OPS Delivers (contract deltas)

- **OPS-044**: `Notification.type` gains `SUPPORT` (migration 1792000000003);
  the patient-or-system CHECK gains SUPPORT via `type::text` (migration 1792000000004,
  which also makes the entity's documented canonical at-most-once index
  `UQ_notification_idempotency_key` REAL — partial unique, benefit to ALL producers);
  6 Persian templates in the EXISTING catalog, in_app ONLY;
  `SupportNotificationService` (locked events: ticket.created/assigned, customer_reply,
  escalated/resolved/reopened), recipients derived ONLY from the org/membership model,
  causing actor excluded, suspended accounts excluded (live check), dedupe key
  `support:<event>:<ticket_id>:<recipient>`, metadata = `{ticket_id, event}` ONLY, all
  post-commit + best-effort; unread-count + list opened to the support role.
- **OPS-045**: `GET /support/tickets/:id/customer-context` — `access_reason=ticket_id`
  EXACT (else 403 `SUPPORT_CONTEXT_REASON_INVALID`); CLOSED → 403; exactly 3 levels,
  NO L3 endpoint; account = masked email (`c***@domain`)/role/status/member-since/
  has-patient-profile; product_state = active medication count + active plan flag;
  care_summary ONLY with `support.context.read_care`: active medication names (≤20,
  custom_name else `داروی #<id8>`), plan flag, 14-day adherence BAND
  (good ≥0.8 / medium ≥0.5 / low, null when no completed occurrences), ≤5 recent
  same-org technical events via SupportTicketEvent. Explicit projection (never an ORM
  dump); audit `support.context.view` per access with levels + field KEYS (never data);
  policy-level denials deny-audited. Patient-less customer → truthful empty context.
- **OPS-046**: `POST /support/tickets/:id/messages` (Idempotency-Key REQUIRED;
  visibility ∈ {CUSTOMER, INTERNAL} client-selectable, SYSTEM server-only → 400;
  author_role SERVER-DERIVED customer→CUSTOMER / staff→AGENT; INTERNAL gated by the
  LOCKED `support.ticket.note_internal`; CLOSED denies replies with
  SUPPORT_TICKET_CLOSED; conversation_seq assigned under a conversation row lock,
  MAX+1, unique-index backstop), `PATCH .../messages/:id` (creator-only, row preserved,
  edited_at set), `DELETE .../messages/:id` (creator-only SOFT delete — no physical
  delete), `PATCH .../read` (per-actor participant `last_read_at`, server-side);
  audits `support.message.create/edit/delete` carry author_role/visibility/length/ids —
  NEVER text; unread list math made visibility-aware (a customer's unread NEVER counts
  INTERNAL); `customer_reply` notification wired to the OPS-044 service on customer
  posts (post-commit, best-effort). List/detail/thread of OPS-043 stay compatible.
- **OPS-047**: strict idempotency for `POST /support/tickets` (key REQUIRED → 400;
  scope = principal + method + path + canonical payload; identical retry replays the
  stored response; conflicts → 409 `SUPPORT_IDEMPOTENCY_KEY_CONFLICT`) on the REUSED
  `public.api_idempotency_keys` (no second table, no schema change); the app.module
  idempotency prefix extension for support uses NATIVE path-to-regexp v8 syntax with
  the two strict POSTs excluded from the principal-less replay cache; messages keep
  the OPS-040 dedupe key as authority, hardened with the same conflict semantics;
  throttling via the EXISTING @nestjs/throttler on both POSTs (limits in §5);
  **Attachments: DEFERRED — OPS-004 #8** (§6).

---

## 4. Idempotency Semantics (final, as implemented)

- **Storage**: the existing `public.api_idempotency_keys` — NO second table, NO schema
  change, NO migration.
- **Scoping (ticket create)**: storage key = `sha256(<user_id>:<raw Idempotency-Key>)`;
  endpoint column = `POST /support/tickets#sha256(canonical JSON payload)`. A retried
  request therefore matches on (principal, method, path, payload) — exactly the locked
  scope. The record commits INSIDE the create transaction: a losing concurrent race
  rolls back its whole ticket write and resolves against the winner (replay or 409) —
  a replay can never resurrect a half-created ticket.
- **Semantics**: same key + identical request → the ORIGINAL response is replayed
  (one row forever); same key + different payload (or different path-resource for the
  principal) → 409 `SUPPORT_IDEMPOTENCY_KEY_CONFLICT`; the same raw key from a
  DIFFERENT principal is a different storage key — independent, no replay, no leak
  ("no bypass via header/ID churn").
- **Messages**: the OPS-040 `dedupe_key` (`sha256(<conversation>:<key>)`, partial
  UNIQUE with conversation_id) remains authoritative ("both valid" per the roadmap).
  Hardened with the same conflict rules: same key + different content → 409; same key
  + different author on the same conversation → 409; identical retry → the SAME single
  row (fast path AND 23505 race catch). Message keys are conversation-scoped by the
  OPS-040 entity design (documented, not hidden).
- **Middleware**: the app-level `IdempotencyMiddleware` remains a best-effort replay
  cache for the OTHER support mutations (PATCH/DELETE etc.). Support joins its route
  prefixes with the NATIVE v8 wildcard `support/{*path}` — the legacy `support/(.*)`
  spelling is REJECTED by path-to-regexp 8.4.2 outright and only survives through
  Nest's `LegacyRouteConverter` auto-convert (with a deprecation warning); verified
  empirically against path-to-regexp 8.4.2 + @nestjs/core 11.2.3 before writing. The
  two strict POSTs are `.exclude()`d so the pre-guard, principal-less cache can never
  pre-empt the conflict semantics or answer one principal with another's response.
- **Tested (all 4 mandated combos)**: same key same path same payload → replay;
  same key same path different payload → 409; same key different path → per-resource
  scoping rules (create: 409-class conflict semantics / messages: independent by
  design — both asserted); same key different method → no interference (key is
  meaningless off the POST contract; asserted).

## 5. Throttle Semantics (chosen limits — never hidden)

Existing `@nestjs/throttler` APP_GUARD (global 100 req/60s) with per-route overrides:
`POST /support/tickets` → **20/min**; `POST /support/tickets/:id/messages` → **60/min**;
`GET .../customer-context` (OPS-045) → **20/min**. 429 is produced by the guard and is
tested for both POSTs (ops-047-e2e steps 11/12). Tracker = request IP (throttler
default); limits are per window of 60s. Documented in OpenAPI on all three routes.

## 6. Attachments — **DEFERRED — OPS-004 #8**

The locked ledger decision was read FIRST, as mandated: *"Attachments out of V1 —
architecture contract only; no attachment UI until real infra … OPS-047 decides
nothing to implement"* (PO-SIGNED, docs/operations/OPS-004-IMPLEMENTATION-REPORT.md
decision #8). Accordingly NOTHING was implemented: no endpoint, no table, no multer,
no storage abstraction, no UI. `chat_messages.attachment_meta` remains the reserved
column the OPS-040 entity documents ("no code path writes it in Phase 4"). The e2e
probes the absence (`POST .../attachments` → 404). The §29D architecture contract
governs any future attachments step.

## 7. Migrations

OPS-044 shipped the only Phase-4 migrations:
- `1792000000003-SupportNotificationType` — enum ADD VALUE 'SUPPORT'; down = documented
  enum type rebuild (DROP DEFAULT → TYPE → SET DEFAULT 'SYSTEM').
- `1792000000004-SupportNotificationConstraints` — CHECK widened via `"type"::text IN
  ('SYSTEM','MARKETING','SUPPORT')` in BOTH directions (avoids PG unsafe-use on
  re-up); `UQ_notification_idempotency_key` partial unique; 6 Persian in_app templates.
- up/down/up verified on a fresh DB (salamat_mig_dbg) and the dev DB migrated through
  them. OPS-045/046/047 required NO migrations (additive code only; reused tables).
- `DB_SYNCHRONIZE=false` pinned in all e2e boots (production path = migrations only).

## 8. Test Results (this phase)

- Unit (new): support-notification.spec 10/10; support-customer-context.spec 8/8;
  support-ticket-messages.spec 28/28 (24 mandated + 4 OPS-047 conflict cases);
  support-ticket-create-idempotency.spec 6/6; mutations spec 14/14 (extended for
  idempotency); DTO spec unchanged-green.
- E2E (fresh DB per run, real server, migrations only): ops-044-e2e 18/18;
  ops-045-e2e 13/13; ops-046-e2e 19/19 (re-run GREEN after the OPS-047 hardening);
  ops-047-e2e 14/14.
- Full matrix: **135 suites = 121 pass / 14 pre-existing fail (80 tests)** — the same
  14 failing suites/80 tests as the pre-Phase-4 baseline. NOTHING was silenced,
  deleted, or weakened; no test was excluded to claim green.

## 9. Baseline Integrity

| Gate | Value | Status |
|---|---|---|
| `npx tsc --noEmit` | 21 errors, all in untouched pre-existing files | unchanged |
| `npm run build` | 0 errors | PASS |
| `npm run openapi:check` | EXIT=0 | PASS |
| Full jest | 14 pre-existing fail suites (80 tests) — identical set | unchanged |
| eslint (touched files) | 0 new errors (1 PRE-EXISTING app.module.ts:103 `undefined as any`, proven via `git stash` at HEAD) | PASS |

## 10. Performance Review (measured, no speculative rewrites)

- OPS-043 EXPLAIN evidence stands: inbox list = Index Scan
  `IX_support_conversations_org_status` (0.057ms); `q` search = bounded Seq Scan at
  this corpus (pg_trgm deferred by the OPS-031 convention).
- Query counts (DB_LOGGING=e2e): list = 5 at limit 20 AND 50 (no N+1); detail = 14
  constant; thread = 8; context = bounded AND constant per data shape (rich customer
  ~16–21 warm; simple customer strictly fewer — truthful branch skipping, no N+1).
- OPS-046/047 adds: one conversation row lock + MAX(seq) + insert + updated_at touch +
  audit per message (constant); idempotency adds ONE PK lookup + one insert inside the
  transaction (constant); the read-marker is a single UPDATE/INSERT. All bounded,
  parameterized, index-backed.
- Deliberate non-optimizations (documented): message-content search stays ILIKE
  (corpus-bounded); no cursor change; no speculative rewrites.

## 11. Security Review (OPS-040 → 047)

- ONE authorization path: every id-based route re-enters
  `SupportTicketsService.authorizeTicket` (route-policy coverage spec holds the
  invariant); live permission re-checks inside the policy (revocation = next request);
  suspended accounts fail closed; cross-org staff → 403 SUPPORT_CROSS_ORG; non-staff
  foreign actors → 404 (no existence leak); every meaningful policy denial writes ONE
  `support.access_denied` row with no ticket content and no org leak.
- INTERNAL messages: enforced at the DATA-ACCESS layer for reads (customers receive
  CUSTOMER+SYSTEM only), the unread filter is now visibility-aware, edits re-check
  `support.ticket.note_internal` live, and every message audit carries length only.
- SYSTEM visibility is server-only (DTO enum + service guard — both reject client
  attempts before any write).
- Context (health-adjacent): minimum-necessary projection, no measurements/symptoms/
  notes/progress anywhere in responses or audits; masked email; levels + field KEYS in
  audits only; no L3 endpoint exists.
- Idempotency: principal-composite storage keys make cross-principal replay
  structurally impossible; conflicts fail LOUD (409) instead of silently duplicating;
  the replay cache is excluded exactly where that cache would be principal-blind.
- Client-supplied identity fields (org_id, recipient ids, author_role, visibility,
  assignee, access flags) are never trusted anywhere in 044–047.
- Notifications never carry health/message content (metadata = ticket_id + event).

## 12. Database Review

No destructive schema change in Phase 4; both migrations are additive with verified
reversible downs (documented type rebuilds); the enum/CHECK cycles are text-based by
construction. All Phase-4 queries are parameterized (no string interpolation of
values); identifiers are quoted where required. New indexes come exclusively from the
locked OPS-040/044 design (partial uniques UQ_support_message_dedupe/seq,
UQ_notification_idempotency_key, UQ_support_one_open_case) — all integrity backstops
that the services additionally handle race-safely in code.

## 13. Notification Truthfulness

The email/push/sms providers of this repo are STUBS that return fake ACCEPTED results.
SUPPORT notifications therefore route through in_app ONLY and nothing in the code,
OpenAPI, or tests claims an email/push/sms send or a delivered state. Delivery is
best-effort post-commit; failures are logged and never break the mutation. Dedupe is
canonical (stable key + unique index), so at-most-once per (event, ticket, recipient)
is a real guarantee, not an aspiration.

## 14. OpenAPI Final Check

`openapi:check` EXIT=0. Documented in this phase: SUPPORT in Notification.type;
unread-count semantics for the support role; `/customer-context` with
`access_reason=ticket_id`, 3-level response schema and privacy semantics; message
POST/PATCH/DELETE + `/read`; **Idempotency-Key** (required) on both POSTs with
conflict semantics; **409** codes (SUPPORT_ACTIVE_CASE_EXISTS |
SUPPORT_IDEMPOTENCY_KEY_CONFLICT; message conflicts); **429** on the three throttled
routes; **visibility** CUSTOMER|INTERNAL (SYSTEM server-only) and **access_reason**
exact-value semantics. A scanner false-positive was fixed and disclosed:
`openapi-validate-paths.py` ROUTE_RE matched `@Headers(...)` as a HEAD route
(`Head(?!ers)`).

## 15. Panel (§H of OPS-044) — Verified, Zero Changes

`NotificationsBadge.jsx` consumes `GET /notifications/unread-count` and renders
`data.count` with NO client-side type filter (also none in `notificationApi.js`);
`/notifications` list/unread-count are type-agnostic server-side. SUPPORT-type
notifications therefore participate in the existing bell automatically — the mandated
"minimum participation, no new notification center" required ZERO panel changes, and
none were made (panel HEAD `dfc8b31`, clean, pushed).

## 16. Risks (honest)

1. The idempotency middleware remains best-effort (documented platform behavior):
   if its cache write fails the request still executes — for the two strict support
   POSTs the service-level unique backstop still guarantees exactly-once, so the
   mandate holds even in the degraded path.
2. Throttler state is in-memory per instance (library default). Single-instance V1:
   correct; horizontal scaling would need a shared store — DEFERRED (no invented
   infra).
3. `public.api_idempotency_keys` has no TTL/housekeeping — rows accumulate
   (pre-existing platform trait; support reuses it without inventing a cleanup that
   the rest of the platform doesn't have). Flagged for a future housekeeping step.
4. Payload canonicalization for the create-conflict hash is key-sorted JSON of a flat
   DTO — sufficient for the locked contract; if the create DTO ever gains nested
   structures the canonicalizer already sorts recursively.
5. The 429 tracker is IP-based (throttler default): users behind a shared NAT share
   the budget. Chosen and disclosed, not hidden.

## 17. Deferred / NOT implemented (on purpose)

- **Attachments — DEFERRED — OPS-004 #8** (see §6).
- Email/push/sms delivery for SUPPORT (stub providers — see §13).
- SLA/working-hours timers (OPS-004 #7), realtime/websockets (OPS-004 #9),
  consultation (OPS-004 #12) — all locked out-of-V1 before Phase 4.
- Route-guard (non-policy) 403s remain outside the deny-audit contract (OPS-041
  semantics; verified in ops-045-e2e — exactly the policy-level denial is audited).
- Rate-limit/anti-abuse infrastructure beyond the existing throttler (mandate: do not
  invent).

## 18. Deviations & Corrective Fixes (all disclosed in their commits)

1. Commit message convention `feat(ops-NNN):` instead of the roadmap's `OPS-0NN:`
   (repo convention; §2).
2. `openapi-validate-paths.py` ROUTE_RE false-positive fix (`Head(?!ers)`) — scanner
   correction, not a spec change (OPS-046 commit body).
3. Unread list math made visibility-aware (INTERNAL never counts for customers) — a
   required correctness completion of the OPS-043 filter for the OPS-046 contract
   (OPS-046 commit body).
4. One pre-existing runtime ESCAPE-string defect was corrected under OPS-043 (before
   Phase 4) — already disclosed in `00a371d`; listed here for the 040→047 review
   completeness.
5. Lint-typing hardening applied to OPS-044/045 spec files' mock accessors (no
   behavior change; disclosed in the OPS-046 commit body).

## 19. Phase-5 Gate — **NOT auto-ready**

Phase 4 being green does NOT make Phase 5 ready. Explicit preconditions still open:
product sign-off on the Phase-5 scope itself; attachments remain blocked on the OPS-004
#8 infra decision (storage, signed URLs, AV/size policy) — no green test changes that;
email/push delivery remains a stub-provider question (real providers + delivery
semantics must be specified before any claim); idempotency-key housekeeping/TTL and a
shared throttler store need product/infra decisions for multi-instance deployment; and
Phase-5 items must each re-run the same evidence-first gate (no inherited readiness).

## 20. Final Status Lines

```
OPS-044 — COMPLETE / commit: 564f75a
OPS-045 — COMPLETE / commit: 62364e5
OPS-046 — COMPLETE / commit: a7eddbc
OPS-047 — COMPLETE / commit: 816ef78
PHASE 4 — READY
```

Stop conditions: none triggered. No cross-org authorization failure, no privacy
failure, no unsatisfiable audit, no idempotency duplicate, no INTERNAL leak, no
forbidden health data, no forced fake provider, no OpenAPI misrepresentation, no
own-change test failures, no unsafe schema change.
