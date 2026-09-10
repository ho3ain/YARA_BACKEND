# PHASE 5 — IMPLEMENTATION REPORT (Support Workspace UI)

Status: **COMPLETE** — OPS-050…OPS-054 all implemented, gated, independently committed.
Per-OPS details: §OPS-050 below + `PHASE-5-OPS-051-IMPLEMENTATION-REPORT.md` +
`PHASE-5-OPS-052-054-BATCH-REPORT.md` (contracts, security, audits, static audits,
baseline comparison, risks). Final commit map — backend `b7f81ab`, panel `6882a56`,
patientApp `a1e2b3a`.

Verdicts:
- OPS-050 — COMPLETE / commits: backend `0e80743`, panel `7031bb7`, patientApp `a1e2b3a`
- OPS-051 — COMPLETE / commits: backend `07a3fbe`, panel `5308c64`
- OPS-052 — COMPLETE / commit: panel `e6773c9`
- OPS-053 — COMPLETE / commit: panel `1473f17`
- OPS-054 — COMPLETE / commits: backend `b7f81ab`, panel `6882a56`

**PHASE 5 — COMPLETE** (all gates green; baselines unchanged: backend 14 suites/80
tests + 21 tsc; static/mock audits zero).

Repos at Phase-5 start: backend `bab1d88`, panel `dfc8b31`, patientApp `485a872`.
Preflight (decisions locked before implementation): `salamat_backend/docs/ops/PHASE-5-PREFLIGHT.md`.

---

## OPS-050 — Kill the bundled FAQ corpora via the CONTENT platform

**Verdict: OPS-050 — COMPLETE**

### Decision (locked in preflight, executed as locked)

The FAQ source of truth is the CONTENT platform (`GET /content/articles`), per the OPS-004
product decision #10. No new backend domain, no new table, no new endpoint was created for
FAQ. One documentation-only backend spec change was required and is disclosed below.

### Backend (`salamat_backend` @ `0e80743`)

`openapi/openapi-v1.yaml`, `/content/articles`:
- documented the real `q` parameter (the spec said `search` — a name the `ListArticlesDto`
  whitelist strips, so no client could ever have used it);
- removed the `status` query parameter — the controller serves `PUBLISHED` only and the DTO
  has no such field; documenting it invited clients to send a silently-ignored filter.

No source code changed. Verification: `npm run openapi:check` = 0 · `npx tsc --noEmit` = 21
errors (pre-existing baseline, unchanged) · `jest` = 14 failing suites / 80 tests
(pre-existing baseline, unchanged, re-run this session).

### Panel (`salamat_panel` @ `7031bb7`)

- `contentApi.listContentArticles({ q, page, limit })` → `GET /content/articles`; bounded
  request (limit 10); registry entry + OpenAPI snapshot refreshed from the backend.
- `useContentArticles` — react-query, session-scoped key (viewerId), `placeholderData`
  keeps the previous page during refetch; no `useEffect` fetching.
- `FaqPage` (`/support/faq`, Sidebar «پرسش‌های متداول»): form-submit server search;
  skeleton / truthful empty / error + retry / **distinct 403 «مجاز نیستید»** — role
  `support` is locked out of content reads by `content-authorization.foundation.spec` (line
  69), so the page renders its own forbidden state for that role (never collapsed into
  empty). Widening content roles to SUPPORT was **not** done (product decision, preflight).
- Insert-into-reply: `location.state.faqInsert{returnTo}` → picking an entry navigates back
  with `faqInserted{id, title, text=summary}`. Pure navigation hand-off — no mutation, never
  auto-send; outside insert mode rows are not buttons (no dead affordance).
- **Truthfulness note:** `/content/articles` carries `summary` only (no body field), so the
  inserted text is the summary. Documented, not faked.

Tests: 22 suites / 96 tests pass — 8 new FaqPage tests (pending, real render, `q` param,
empty, error+retry, 403-distinct, insert hand-off, no dead buttons) + apiContract parity.

### patientApp (`salamat_patientApp` @ `a1e2b3a`)

- Deleted the bundled corpus: `model/helpTopics.ts` (12 fabricated Q&A rows),
  `model/searchHelp.ts` (local normalization search) and both test files; zero remaining
  consumers (verified by grep before deletion).
- `contentApi.listArticles({ q?, topic_id?, language?, page, limit })` →
  `GET /content/articles` with the DTO's exact `q`; the existing `contentApi.feed` contract
  (`GET /content/for-me`, page/limit ONLY) is untouched.
- `useFaqArticles` — react-query, session-scoped key (`authStore` user_id, the same source
  `useContentQueries` uses), 400 ms debounce (app's existing convention), bounded limit 20.
- `SupportScreen`: search + browse are server states — skeleton while loading; on failure
  exactly **«FAQ در دسترس نیست»** + «تلاش مجدد» (a failed request is never rendered as
  empty); truthful empties («نتیجه‌ای پیدا نکردیم» / «هنوز پرسشی ثبت نشده است»); result
  count from the server `total`; browse group hidden while searching; expanded article with
  no summary shows «برای این پرسش هنوز متن راهنمایی ثبت نشده است» — never padded.
- Removed per-topic action destinations (the FAQ contract carries no destinations — none
  fabricated) and the never-consumed `topicId` route param that was grounded in bundled ids.
- Contract tests pin URL, param names (`q`, never `search`/`status`), and the page→entry
  mapping including null summary/topic.

Tests: 84 suites / 857 tests pass (contract suite +4, screen help tests rewritten to the
server contract) · `tsc --noEmit` clean.

### Static gate (directive-mandated)

- `grep "FAQS: FAQItem\[\]" src` (patientApp) → **0 matches**.
- Bundled-array hunt: `grep "HELP_TOPICS\|searchHelpTopics\|helpTopics" src` → **0 matches**
  in patientApp; panel never had one.

### Commits (independent, per directive)

| Repo | Before | After |
|---|---|---|
| salamat_backend | `bab1d88` | **`0e80743`** |
| salamat_panel | `dfc8b31` | **`7031bb7`** |
| salamat_patientApp | `485a872` | **`a1e2b3a`** |

### Gate

- Real API only, zero mock production data: **PASS**
- Server `q` search, bounded requests, all data states incl. distinct 403: **PASS**
- Insert returns real content to composer, never auto-sends: **PASS**
- Mobile unavailable ⇒ exactly «FAQ در دسترس نیست»: **PASS**
- Static gate greps = 0: **PASS**
- Baselines unchanged (backend 14 suites/80 tests, 21 tsc): **PASS**

---

## OPS-051…OPS-054 — see the dedicated reports

- `PHASE-5-OPS-051-IMPLEMENTATION-REPORT.md` (inbox; category-read endpoint disclosure)
- `PHASE-5-OPS-052-054-BATCH-REPORT.md` (detail workspace, context panel, admin
  management; workload-source deviation disclosed in its §7/§16)
