# PHASE 5 PREFLIGHT NOTE (OPS-050…054)

Verified at: backend `bab1d88` (clean) · panel `dfc8b31` (clean) · patientApp `485a872` (clean).

## The FAQ architecture decision (OPS-050 A) — RESOLVED, not ambiguous

OPS-004 decision #10 (PO-SIGNED, docs/operations/OPS-004-IMPLEMENTATION-REPORT.md):
**"KB = content-platform content type — one source for mobile + panel + agent … OPS-050
builds KB on content lifecycle/taxonomy; mobile FAQAccordion hard-code replaced by same
API; same authz as content reader."** → **OPTION A (Content)**. No
`support_canned_responses` table, no second FAQ storage, no parallel lifecycle.

## Contract facts verified (source code wins over docs)

1. `GET /content/articles` (content.controller.ts): published-only browse, real query
   params `topic_id` / `q` / `language` / `page` / `limit` → `{items:[{id,slug,title,
   summary,cover_url,language,reading_minutes,published_at,topic}],page,limit,total,
   has_more}`. `@Roles(PATIENT, CAREGIVER, ADMIN)`; `content-authorization.foundation.spec`
   LOCKS that SUPPORT is NOT a content role (line 69). RolesGuard is role-based —
   permission lists cannot widen it.
2. **Pre-existing backend doc/impl mismatches on this endpoint (fixed truthfully in
   OPS-050, doc-only):** the OpenAPI documents a `search` query param while the DTO
   reads `q` (whitelist strips `search`), and documents a `status` filter the
   controller ignores (it forces PUBLISHED; the DTO has no such field).
3. **Panel OpenAPI snapshot is STALE** (predates the whole Phase-4 support surface) —
   refreshed from the backend repo before any registry work (apiContract gate).
4. **Panel support-role agents CANNOT read content (403, locked).** Decision #10's
   "one source for mobile + panel + agent" is therefore only partially realizable
   today: mobile (patient) FAQ works; the PANEL FAQ page renders the truthful
   forbidden state for role `support` and works for role `admin`. Widening content
   roles to SUPPORT would change a locked authorization posture — NOT done; reported
   as a product decision (PHASE-5 report §Risks/§Deferred). No fake capability.
5. **OPS-051 capability gap discovered:** NO support-categories list endpoint exists
   anywhere (the mandated inbox category filter cannot be populated truthfully).
   Minimal compatible fix: read-only `GET /support/categories` (support.ticket.read,
   enabled-only projection) added WITH OPS-051 and disclosed in its commit + report;
   OPS-054 adds the roadmap-sanctioned admin CRUD around the SAME table
   (no duplicate storage; audit `support.category.*`).
6. OPS-052/053 contracts fully present (messages cursor before_seq, PATCH read,
   Idempotency-Key, TICKET_CHANGED, allowed_actions, customer-context with exact
   access_reason). NO ticket-events/timeline endpoint exists in the detail response →
   NO timeline will be rendered (mandate: do not fake).
7. OPS-054: roster/suspension reuse the EXISTING OPS-012 surface
   (`/admin/organizations/{org_id}/members…`, permission `org.member.manage`, audit
   `org.member.*`); workload derives truthfully from `GET /support/tickets` totals
   (status[]/assignee filters); categories admin CRUD is MISSING backend → implemented
   in OPS-054 with a new `support.category.manage` permission (migration, admin+support
   role seed) plus a live membership-role policy check (supervisor/admin in the
   handling org; agents 403, deny-audited).
8. Panel conventions to reuse (OPS-024/025/022): MUI theme (RTL, Vazirmatn, teal
   primary), ONE OperationsShell + WORKSPACES (support at `/support` — currently the
   honest empty landing), RequireRole/RequirePermission guards + usePermission,
   session-scoped React Query keys, axios client with error-envelope normalization +
   single-flight 401 refresh, endpoint REGISTRY + apiContract test (raw `api.*("…")`
   calls fail the suite), `renderWithAuth` test util, admin pages as the table/filter/
   pagination pattern (form-submit search — no debounce convention in the panel).
9. patientApp conventions: react-query v5 (user-scoped keys, `has_more` trusted),
   content endpoint module + contract tests at the apiClient boundary, local 400ms
   `useDebounce` pattern, SupportScreen's help group currently renders the bundled
   `HELP_TOPICS` corpus with CLIENT-side `searchHelpTopics` — to be replaced by the
   real API (server `q` search) with the truthful fallback «FAQ در دسترس نیست».
   `Support.Home { topicId }` has no other navigation callers (safe to re-contract).

## Plan (execution order, one commit each)

OPS-050 Content-Faq (backend spec truth fix + snapshot refresh + panel FAQ page +
patientApp real-API help) → OPS-051 Inbox (+ minimal categories read endpoint,
disclosed) → OPS-052 Ticket detail (no timeline — documented) → OPS-053 Context panel →
OPS-054 Admin categories/roster/workload (backend CRUD sanctioned by the roadmap) →
final Phase-5 review + report.
