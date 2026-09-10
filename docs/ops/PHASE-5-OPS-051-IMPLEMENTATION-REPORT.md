# PHASE 5 — OPS-051 IMPLEMENTATION REPORT (Support Inbox UI)

## 1. Status

**OPS-051 — COMPLETE**

Independent commits, one per repo. OPS-050 untouched (one style-only lint fix inside a
pre-existing OPS-050 test file is disclosed in §11). OPS-052/053/054 NOT started.

| Repo | Before | After | OPS-051 commit |
|---|---|---|---|
| salamat_backend | `2b813d2` | `07a3fbe` | backend additive endpoint (separate, disclosed) |
| salamat_panel | `7031bb7` | **`5308c64`** | `feat(ops-051): Support Inbox …` |
| salamat_patientApp | `a1e2b3a` | `a1e2b3a` | not touched (no mobile scope in OPS-051) |

## 2. Preflight findings

- **OPS-043 contract verified in source** (`support-tickets.controller.ts`,
  `support-ticket-query.dto.ts`, `support-ticket-queries.service.ts`) — see §3. Nothing was
  assumed from visuals.
- **Category filter gap (disclosed in preflight, confirmed):** NO support-categories list
  endpoint existed anywhere, while the list contract filters by a real category uuid.
  Resolution per the locked preflight decision: additive read-only
  `GET /support/categories` shipped WITH OPS-051 (§3.2, separate backend commit).
- **Assignee identity:** the list projection carries `assignee_id` only — no names. The
  admin roster endpoint (`org.member.manage`) is not callable by support agents, so the
  UI renders «من» for the viewer's own id, «تخصیص‌نیافته» for null, and the raw uuid
  otherwise (truthful; no invented name resolution).
- **No ticket-detail route existed.** The inbox links each row's subject to the canonical
  path `/support/tickets/{conversation_id}`; that route is registered as a RESERVATION
  rendering an honest «جزئیات تیکت هنوز در دسترس نیست (OPS-052)» screen — no ticket data,
  no endpoint calls, back link to the inbox. The OPS-052 workspace itself was NOT built.
- **Notifications:** the shared Topbar already consumes `GET /notifications/unread-count`
  (OPS-044 `NotificationsBadge`). Reused as-is; no second source. The list contract's real
  `has_unread` filter is NOT shipped in this pass (outside the mandated filter set);
  documented as available capability.
- **Bulk assign gap:** backend has only single-ticket `PATCH /support/tickets/{id}/assignee`.
  No bulk endpoint ⇒ NO bulk-assign UI (§8).

## 3. Exact API contract used

### 3.1 `GET /support/tickets` (OPS-043, unchanged)

Query (verified against `ListSupportTicketsQueryDto`): `q` (≤64, escaped server-side),
`status[]` (NEW/OPEN/IN_PROGRESS/WAITING_USER/RESOLVED/CLOSED, repeatable),
`priority[]` (LOW/NORMAL/HIGH/URGENT, repeatable), `category` (uuid), `assignee`
(`me`|`none`|uuid), `has_unread` (bool), `escalated` (bool), `updated_from`/`updated_to`
(ISO date-time, inclusive), `sort` (updated_desc|updated_asc|created_desc|created_asc,
default updated_desc), `page` (≥1, default 1), `limit` (≤100, default 50).
**No `organization_id` parameter — scope is server-derived** (active support-team orgs +
customer-first own tickets; `support.ticket.read` live-checked, deny-audited).

Response: `{ total, page, limit, items: [{ conversation_id, subject, status, priority,
category_id, assignee_id, escalated, created_at, updated_at }] }`.

### 3.2 `GET /support/categories` (NEW, additive — backend commit `07a3fbe`)

Guard: `JwtAccessGuard + PermissionGuard` with `@Permissions('support.ticket.read')`
(LIVE resolution, fail-closed, 403 `PERMISSION_DENIED`). Response:
`{ items: [{ id, slug, name_fa, parent_id }] }` — enabled-only (data-access layer),
`name_fa` order, hard-bounded 200 (documented in spec + schema `maxItems`).
Read-only over the canonical `communication.support_categories` table — no parallel
storage; OPS-054 adds the roadmap-sanctioned admin CRUD around the SAME table.

## 4. UI implementation

`src/pages/support/SupportInboxPage.jsx` (+ `FilterSelect` helper on MUI
`TextField select` — real accessible labels), `src/api/supportApi.js`,
`src/api/hooks.js` (`useSupportTickets`, `useSupportCategories`),
`src/api/endpoints.js` (`support.ticketsList`, `support.categoriesList`),
`src/api/http.js` (opt-in `paramsSerializer` forward + `serializeQuery`),
`src/pages/support/TicketDetailRoute.jsx` (reservation), router `/support/tickets` +
`/support/tickets/:ticketId` (both under the existing `RequireRole(support)`),
Sidebar «صندوق تیکت‌ها» (Inbox icon).

Table columns = real fields only: موضوع (link) · وضعیت (chip) · اولویت (chip, color +
text — never color alone) · دسته‌بندی (real name via categories, else raw uuid) ·
کارشناس (من/تخصیص‌نیافته/uuid) · ارجاع («ارجاع‌شده»/«—») · آخرین به‌روزرسانی (fa-IR).
States: LinearProgress+skeleton rows (initial), refetch progress bar with previous view
preserved, truthful empty («هنوز تیکتی ثبت نشده است.») vs filtered-empty («با این
معیارها تیکتی یافت نشد.»), server error + «تلاش مجدد», distinct 403 «مجاز نیستید…»,
normal populated. RTL/Persian-first via the existing shell direction; MUI OPS-025
components only.

## 5. Authorization behavior

- Route gated by existing `RequireRole WORKSPACE_BY_KEY.support.roles`; the UI never
  broadens access and NEVER sends `organization_id` (asserted by test: no call carries it).
- 403 from the list is rendered as its own forbidden state — never as empty data
  (test: 403 → «مجاز نیستید», no rows, no empty message).
- The new categories endpoint is enforced by the shared live PermissionGuard (fail-closed);
  UI hides nothing security-relevant (hide ≠ authorize — the backend gate is the authority).

## 6. Filter/pagination behavior

- The params object built by `buildTicketListParams` IS the whole react-query key → every
  filter change issues EXACTLY one new request (test: calledTimes(1) after mockClear).
- Repeatable arrays are serialized `status=A&status=B` via `serializeQuery` — axios'
  default `status[]=…` would not bind to the DTO and the filter would silently vanish
  (pinned by unit tests, including the wire string).
- Pagination: URL page/limit ⇄ MUI TablePagination (0-based UI ↔ 1-based server);
  `limit` hard-capped at the DTO's 100; rows-per-page options 10/20/50/100.
- Search: form-submit (`q` bounded to 64 client-side too), not per-keystroke.
- No `useEffect` fetching (the single `useEffect` syncs the search input to URL changes).

## 7. Saved views

«تیکت‌های من» (assignee=me) and «تخصیص‌نیافته» (assignee=none) as honest URL-state query
presets, plus a conditional «همهٔ تیکت‌ها» clear chip. **No Overdue view** — no SLA/SLO
contract or authoritative overdue field exists; test asserts its absence.

## 8. Bulk assignment decision

**NOT implemented — contract gap.** The backend exposes only single-ticket
`PATCH /support/tickets/{id}/assignee` (with its own authorization); there is no bulk
mutation, and transforming a single-assign endpoint into a client-side loop was rejected
(partial-failure semantics would be untruthful). Roadmap intent (bulk assign با policy)
requires a real backend bulk contract first → deferred to a future OPS with backend work.
Reported per Step 6; judged non-material to inbox acceptance because assignment actions
belong to the detail surface (OPS-052) and no bulk capability exists to bind to.

## 9. Performance decision

Server pagination is the primary protection: page size ≤ 100 ⇒ ≤ ~100 DOM rows ⇒
**no virtualization** (nothing measured requires it). Categories fetched once
(`staleTime` 5 min, asserted: exactly one categories call). No polling, no request storms.

## 10. Tests

- `src/api/supportApi.test.js` (7): wire-format of repeatable arrays, empty-param
  dropping, contracted-fields-only params (no organization_id), 100-limit clamp, 64-char
  q clamp, registry+serializer usage for both endpoints.
- `src/pages/support/SupportInboxPage.test.jsx` (23): all 22 mandated areas — states
  (loading/populated/empty/filtered-empty/error+retry/403-distinct), exact request payload
  per filter (status, priority, category-uuid, assignee me|none, escalated incl. `false`,
  date ISO bounds, q), one-request-per-change, URL pagination + rows-per-page, Mine/
  Unassigned presets, NO Overdue, bounded-scope audit (no organization_id anywhere,
  limit ≤ 100, single categories fetch, server total), a11y (labeled table, real anchor
  links, combobox names), row navigation via the subject link only (rows are NOT
  clickable surfaces), detail-reservation navigation + return.
- apiContract parity suite green against the refreshed snapshot (backend OpenAPI copied
  after the backend change).

## 11. Lint / build / typecheck

- Panel `npm run lint`: **clean** (one style-only fix applied to `FaqPage.test.jsx`,
  an OPS-050 file: `waitFor`+`getByText` → `findByText` — no behavior change, disclosed).
- Panel `CI=true npm run test:ci`: **24 suites / 126 tests pass** (was 22/96).
- Panel `npm run build`: **green**.
- Backend `npx eslint` on touched module: clean. `npx tsc --noEmit`: **21 errors =
  pre-existing baseline, unchanged** (none in the support module). `npm run openapi:check`: **0**.
- Backend `jest`: **14 failing suites / 80 failing tests = pre-existing baseline, exactly
  unchanged**; +1 passing suite (`support-taxonomy.spec`, 2 tests).

## 12. Static mock audit (touched support UI)

`grep` results — all zero in production code: mock/demo ticket arrays (0) · fabricated
counts (0) · hardcoded customer names (0) · SLA/overdue logic (0 — only doc comments and
negative test assertions) · fake unread counts (0) · localStorage/sessionStorage (0 —
the one match is the docstring stating it is not used) · `useEffect` fetching (0) ·
direct axios/api calls outside the registry (0). Tests mock the API boundary only.

## 13. Git commit

- **Panel:** `7031bb7` → **`5308c64`** — 12 files (7 modified, 5 new), +142/−4 in tracked
  files plus new files.
- **Backend:** `2b813d2` → **`07a3fbe`** — 5 files (2 modified, 3 new), additive only.
- **patientApp:** `a1e2b3a` — untouched.

## 14. Risks / deferred items

- **Detail route reservation:** rows navigate to an honest «OPS-052» stub — acceptable
  interim, replaced by OPS-052; disclosed to avoid any impression of a working viewer.
- **Bulk assign** deferred (needs a real backend bulk contract) — §8.
- **Assignee/category names beyond the resolvable sets render as raw uuids** — truthful;
  a staff-readable directory would need a sanctioned endpoint (future work).
- **`has_unread` filter not shipped** (real capability, outside mandated set) — trivial
  follow-up if wanted.
- **Categories list is unpaginated by design** (taxonomy, hard-bounded 200) — contract-documented.

## 15. Next step

OPS-051 is fully green → **next step is OPS-052 (Ticket Detail) ONLY**, on its own gate.
