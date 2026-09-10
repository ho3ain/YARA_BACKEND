# PHASE 5 — BATCH REPORT: OPS-052 → OPS-053 → OPS-054 (Support Workspace UI)

## 1. Executive status

| OPS | Verdict | Panel commit | Backend commit |
|---|---|---|---|
| OPS-052 — Ticket Detail | **COMPLETE** (gate green) | `e6773c9` | — (no backend change) |
| OPS-053 — Customer Context | **COMPLETE** (gate green) | `1473f17` | — (no backend change) |
| OPS-054 — Agents/Categories Mgmt | **COMPLETE** (gate green) | `6882a56` | `b7f81ab` (additive, disclosed) |

Each OPS was implemented, tested, gated, and committed independently, in order. No
OPS-050/051 code was modified. patientApp untouched (`a1e2b3a`). No Phase-6 work.

**Final Phase-5 recommendation (§18): all five OPS gates are green — see §18.**

## 2. Confirmed starting SHAs

- backend `072a481` (code `07a3fbe` = OPS-051 categories endpoint)
- panel `5308c64` (OPS-051)
- patientApp `a1e2b3a` (OPS-050; not touched in this batch)
- OPS-050 commits: backend `0e80743`/`2b813d2`, panel `7031bb7`, patientApp `a1e2b3a`
- OPS-051 commits: backend `07a3fbe`/`072a481`, panel `5308c64`
- Repos clean at batch start; `node_modules` reinstalled via `npm ci` (all three repos).

## 3. OPS-052 implementation + gate

**Routes/shapes verified from source before coding:** `GET /support/tickets/{id}` (detail +
`viewer.scope` + backend-calculated `allowed_actions` + participants + preview),
`GET …/messages` (bounded `before_seq` cursor, newest-first, `next_before_seq`/`has_more`),
`POST …/messages` (Idempotency-Key REQUIRED; visibility CUSTOMER|INTERNAL only; author
server-derived), `PATCH …/read`, `PATCH …/{priority|category|assignee|status}` (OPS-042
machine; 409 `TICKET_CHANGED`; escalation = same-status + `escalated:true`; reopen =
transition to OPEN within the 7-day window).

**Delivered** (`TicketDetailPage.jsx` on the canonical route; stub removed):
- Header: real fields only; categories named via the OPS-051 taxonomy.
- Actions render ONLY from `allowed_actions` (no dead affordances); status targets limited
  to the OPS-042 transition graph (mirrored constant with drift-pinning test; backend
  machine authoritative); RESOLVED/CLOSED + escalation through focus-trapped confirm
  dialogs (summary required for RESOLVED).
- 409 `TICKET_CHANGED` → «این تیکت تغییر کرده است؛ برای ادامه به‌روزرسانی کنید.» + refresh
  of authoritative state; never overwrite/re-send.
- Thread: real cursor pagination (30/page), ascending render, «پیام‌های قدیمی‌تر» with
  scroll preservation; INTERNAL visibly labeled (privacy lives in the backend
  data-access layer, never UI filtering).
- Composer: CUSTOMER/INTERNAL chips (INTERNAL only with `add_internal_note`; SYSTEM never
  selectable); **conservative no-optimistic-append** — thread refetches server-confirmed
  rows; failed sends preserve the draft; Idempotency-Key per LOGICAL send (same failed
  submission retries SAME key; edited/new → new key; two intentional sends → two keys).
- Read marker: once per successfully loaded ticket (ref-guarded) — no storms.
- FAQ hand-off (OPS-050): fills composer, never auto-sends, clears nav state.
- 403 → forbidden, 404 → «یافت نشد», 500 → retry. Responsive grid, keyboard-operable.

**Gate:** 32 detail-page tests (all 27 mandated areas) + 6 API-seam tests; full panel
25/25 suites (164 tests); lint clean; build green; static audit zero.

## 4. OPS-052 commit

Panel `5308c64` → **`e6773c9`**. Files: TicketDetailPage.jsx/.test.jsx (new),
TicketDetailRoute.jsx (deleted), router, supportApi(+test), hooks, endpoints, http,
SupportInboxPage.test (updated to the real route). Contract changes: none.

## 5. OPS-053 implementation + gate

Contract verified: `GET /support/tickets/{id}/customer-context` — `access_reason=ticket_id`
EXACT; route gate `support.context.read_basic`; care_summary needs `context.read_care`;
CLOSED → 403 `SUPPORT_TICKET_CLOSED`; audited `support.context.view` (field KEYS only);
projection allow-list {ticket_id, access_reason, levels, account{masked_email, role,
account_status, member_since, has_patient_profile}, product_state{active_medication_count,
active_plan_flag}, care_summary?{names≤20, plan flag, adherence_band, tech events≤5}}.

**Delivered** (`TicketContextPanel.jsx`, mounted for `viewer.scope==='staff'` only):
- L0/L1 render the real projection; **L2 behind explicit «نمایش»** with disclosure
  «دلیل: تیکت #<id8>»; «این مشاهده ثبت شد» appears ONLY after the delivering request
  succeeded (the server audited that access; the panel fabricates no audit record);
- render surface is structurally allow-list-only — measurements/symptoms/notes/diagnoses/
  raw event logs CANNOT render even if a broken server sent them (tested);
- 403 → «مجاز نیستید» (cross-org, permission, closed-ticket alike) — never empty cards or
  zero-values; 500 → error + retry; query key session-scoped user+ticket+params.

**Gate:** 10 panel tests + seam test (exact reason on the wire) + 2 integration tests
(staff mounts / customer scope never calls the endpoint); full panel 26/26 (177 tests);
lint clean; build green; privacy audit zero.

## 6. OPS-053 commit

Panel `e6773c9` → **`1473f17`**. Files: TicketContextPanel.jsx/.test.jsx (new),
TicketDetailPage.jsx (mount), supportApi(+test), hooks, endpoints. Contract changes: none.

## 7. OPS-054 implementation + gate

**Verified:** OPS-012 surface (`GET/POST /admin/organizations/{org_id}/members`,
`PATCH …/members/{member_id}/status` under `orgs.read`/`org.member.manage`, audits
`organization.member.*`); canonical `support_categories` entity (no org column, unique
slug, `enabled` flag); `support_supervisor` role does NOT exist (locked vocabulary —
supervision = `role_in_org` + permission grants); seeding mechanism = migration INSERT
into auth.permissions + role_permissions('admin').

**Backend (additive, commit `b7f81ab`):**
- Migration `1793000000000-SupportCategoryManage`: `support.category.manage` → admin
  (reference grant; no new role).
- `GET/POST /admin/support/categories`, `PATCH /admin/support/categories/{id}` — over the
  SAME table; full management list (disabled included); slug immutable; NO hard delete
  (disabled = lifecycle); 409 duplicate/cycle; audits `support.category.created/updated`;
  LIVE membership policy inside the service: platform admin OR active support-team
  supervisor/admin; agents 403 + `support.access_denied` deny-audit (tested).
- `GET /admin/support/teams/{org_id}/workload` — REAL GROUP BY counts over
  chat_conversations (active statuses, deleted excluded; `orgs.read` gate; non-support_team
  404). **Disclosed deviation from the preflight pin** («workload from OPS-043 list
  totals»): that source is truthful only for a support-staff CALLER — an admin has no
  staff scope on the ticket list and would see fabricated zeros; the roadmap explicitly
  includes backend work in OPS-054, so the counts are served from the SAME table by a
  server aggregate. No fabrication path exists.
- OpenAPI extended; `openapi:check` = 0; 12 service unit tests; tsc 21 = baseline.

**Panel (`SupportAdminPage.jsx`, `/admin/support`, RequireRole admin +
RequirePermission support.category.manage, Sidebar «مدیریت پشتیبانی»):**
- Org selector from the REAL server list (kind=support_team).
- Categories tab: create (client validation mirrors DTO), truthful 409 message, confirmed
  disable / simple re-enable — no delete affordance exists anywhere.
- Team tab: OPS-012 roster (roles/statuses/ended history), confirmed suspend/reactivate
  (server-side access cutoff), add-member with the per-kind role vocabulary, workload
  column = verbatim server counts («—» when absent — never a fabricated zero).
- 403 → «مجاز نیستید»; loading/empty/error/retry everywhere; single-read assertion
  (no parallel data source, no polling).

**Gate:** 16 page tests + seam tests; full panel 27/27 (194 tests); lint clean; build
green; static audit zero (the one `support_agents` hit is a doc comment stating the
table does NOT exist).

## 8. OPS-054 commit

Panel `1473f17` → **`6882a56`**; backend `072a481` → **`b7f81ab`**. Contract changes:
additive only (§7), separately committed and disclosed.

## 9. Exact API contracts used

- OPS-052: detail/messages/read/priority/category/assignee/status (OPS-042/043/046/047) — §3.
- OPS-053: customer-context with exact `access_reason=ticket_id` (OPS-045) — §5.
- OPS-054: reused OPS-012 members surface + NEW additive `/admin/support/categories*` and
  `/admin/support/teams/{org_id}/workload` (§7). No invented endpoints, fields, params,
  permissions (`support.category.manage` is a REAL seeded permission), enums, or codes
  (`SUPPORT_CATEGORY_DUPLICATE`/`SUPPORT_CATEGORY_CYCLE` are implemented in the service).

## 10. Authorization / security verification

- allowed_actions is the ONLY action source; a direct-send test pins that the API layer
  can only express CUSTOMER|INTERNAL and the backend rejects the rest (server = authority;
  UI hiding is not the boundary — asserted in tests).
- INTERNAL notes: visibility enforced by the backend data-access layer; the UI only
  labels what it receives (customer scope never requests staff surfaces — tested).
- Customer context: staff-scope-only mount (tested: customer scope never calls), exact
  reason, allow-list rendering, 403 ≠ empty (tested incl. closed-ticket and cross-org).
- OPS-054: live membership policy (agent 403 + deny-audit, ended membership fail-closed —
  tested server-side); non-privileged panel users hit the real 403 → forbidden state;
  assignment eligibility remains backend-enforced (PATCH assignee validates active
  same-org staff); the panel invents no eligibility logic.
- No cross-org exposure path added: the panel never sends organization_id; scope is
  server-derived on every surface.

## 11. Audit verification

- `support.category.created` / `support.category.updated` — implemented + unit-tested
  (payload: slug/name-length/flags only — never sensitive content).
- `support.access_denied` deny-audit for category-management attempts — implemented + tested.
- `org.member.*` (add/suspend/status_change/remove) — pre-existing OPS-012, reused unchanged.
- `support.context.view` — pre-existing OPS-045; the UI confirmation is rendered only
  after the audited backend read succeeds (tested: no banner while pending).

## 12. Tests and exact results

| Suite | Result |
|---|---|
| TicketDetailPage.test.jsx (OPS-052) | 32/32 |
| TicketContextPanel.test.jsx (OPS-053) | 10/10 |
| SupportAdminPage.test.jsx (OPS-054) | 16/16 |
| supportApi.test.js (seams: list/detail/messages/send/read/status/context/admin) | 15/15 |
| Panel FULL (`CI=true npm run test:ci`) | **27 suites / 194 tests, all pass** |
| Backend support suites (`npx jest src/modules/support`) | 12 suites / 114 tests pass |
| Backend FULL (`CI=true npx jest`) | 14 failing suites / 80 failing tests = **exact pre-existing baseline**; passing 854→868 (new: taxonomy 2, category-admin 12) |

## 13. Lint / build / typecheck

- Panel `npm run lint`: clean. `npm run build`: green (pre-existing source-map warnings
  only). CRA/JS — no TS panel typecheck (JSDoc registry per OPS-022 decision).
- Backend `npx tsc --noEmit`: **21 errors = exact baseline** (none in new files).
  `npm run openapi:check`: 0. `npx eslint` on every touched file: clean (no --fix left
  applied without review; fixes were formatting-only).

## 14. Static mock audit (production src, final sweep)

Zero production-source hits: mock/demo ticket arrays (0) · fabricated counts/workload
(0 — workload renders verbatim server values or «—») · fake SLA/overdue (0) ·
`support_agents` (0 — doc comment only) · localStorage/sessionStorage workflow state
(0) · direct axios/useEffect fetching in new code (0 — registry + react-query only) ·
undeclared endpoints (0 — every call via ENDPOINTS registry, apiContract parity green) ·
duplicate data sources (0 — canonical tables/endpoints only). Tests mock at the API
boundary only.

## 15. Baseline comparison (batch start → end)

| Metric | Start | End |
|---|---|---|
| Backend failing jest suites/tests | 14 / 80 | **14 / 80 (unchanged)** |
| Backend passing tests | 854 | 868 (+14 new, all passing) |
| Backend tsc errors | 21 | **21 (unchanged)** |
| Panel suites/tests | 25 / 164 | 27 / 194 (all green) |
| patientApp | 84/857 green | untouched (`a1e2b3a`) |
| OPS-050/051 behavior | green | green (inbox + FAQ suites unchanged & passing) |

No test deleted, skipped, or weakened anywhere in this batch.

## 16. Risks

- **Workload source deviation** (documented §7): admin-page counts come from the new
  server aggregate, not the OPS-043 list — MORE truthful for admin callers; flagged for
  reviewer attention because it amends a preflight decision.
- Escalation uses the same-status + `escalated:true` backend path; no un-escalate
  contract exists, so the UI offers none (chip-only when escalated).
- Detail-page drafts/idempotency keys live in component refs (memory only) — a full page
  reload during a failed send drops the draft (honest; no localStorage by mandate).
- Category slug is immutable by design; renames of slugs would need a sanctioned contract.

## 17. Deferred items

- OPS-054 bulk assign (needs a real bulk backend contract — unchanged from OPS-051 report).
- `has_unread` inbox filter (real capability, outside mandated scope — unchanged).
- Staff-readable assignee directory (names) — needs a sanctioned endpoint; uuids shown.
- Customer-facing ticket view of the SAME detail route (the page already honors
  `viewer.scope==='customer'` for allowed_actions and context suppression, but dedicated
  customer-UX work was not in OPS-052 scope).

## 18. Final Phase-5 recommendation

Conditions checklist (per the batch directive):
OPS-050 green ✅ · OPS-051 green ✅ · OPS-052 green ✅ · OPS-053 green ✅ · OPS-054 green ✅ ·
final batch verification green ✅ · baselines unchanged ✅ · no fake capability/data ✅ ·
no critical security/privacy/contract issue open ✅ · no material regression ✅.

**Recommendation: PHASE 5 GATES — ALL GREEN.** With OPS-050…054 each independently
committed and gated and no blocking issue remaining, Phase 5 satisfies its own completion
conditions; the consolidated verdict (`PHASE 5 — COMPLETE` per the master
`PHASE-5-IMPLEMENTATION-REPORT.md`, end SHA panel `6882a56`, backend `b7f81ab`) is ready
for the final review gate.
