# PHASE 9 — CONTENT / AUDIENCE / JOURNEY / CAMPAIGN ADMIN — FINAL REPORT

Date: 2026-09-14 · Working language of the repo (report in English like PHASE-8; chat commentary in Persian). Backend = source of truth; the panel is a pure consumer.

## §1 — Verdict & executive summary

All three OPS (090, 091, 092) delivered end-to-end against the EXISTING backend contracts. The one permitted additive backend surface (read-only article audit endpoint) was implemented, spec'd, and e2e-proven. Zero new entities, zero parallel APIs, zero invented fields/permissions/analytics, zero client-side business rules. Additionally, the four pre-existing broken legacy e2e suites were repaired (seed CHECK-case + harness; no assertion changes) and the single cross-suite fixture leak was found and fixed — the combined regression set now passes **twice consecutively on a fresh database (96/96 × 2)**. Trees clean at report time.

**FINAL VERDICT: `PHASE 9 COMPLETE WITH DEFERRED ITEMS`** (deferred items are carried pre-existing debts + push debt, listed in §11; no Phase-9 deliverable is deferred).

## §2 — Rules of engagement honored

- CURRENT→UNDERSTAND→DECIDE→IMPLEMENT→VERIFY→REPORT→COMMIT per OPS; commit messages `feat(ops-090|091|092): …`.
- Zero new domain entities/lifecycles/"Content v2"/parallel content APIs/duplicated models. No client-side ranking, eligibility, audience membership, campaign eligibility, or status-transition decisions (server transition maps are used ONLY to decide which buttons exist; every attempt is decided by the backend).
- React Query only (no useEffect fetching, no localStorage); lifecycle = mutate → authoritative refetch → render, never optimistic, no auto-retry (`onError` also refetches so the UI mirrors the SERVER's state after a refusal).
- Truthful states everywhere: loading / empty / error / 403-denied / 404-not-found / conflict-message are rendered as their own states; no fake data, no placeholder analytics (real `GET :id/analytics` numbers echoed verbatim).
- RTL Persian-first MUI; a11y roles/labels in Persian; no dead affordances (tags/goals/stages have create+list only because the backend defines no mutate routes for them).
- Backend authorization authoritative; FE role gating is navigation UX only. No broad ADMIN grants were made anywhere; no server code was weakened to let the UI pass.
- `npm run lint` (backend) is --fix-bearing — never used as a gate; `npx eslint` used for file checks; the one earlier `--fix` sweep over legacy specs was fully reverted this session and re-applied surgically.

## §3 — Baselines (pre-existing reference)

| Baseline | Value |
|---|---|
| Backend tsc error baseline | **21** (unchanged; verified after every backend change) |
| Migrations | **37** at phase start (fresh `salamat_preflight` rebuild uses all 37) |
| Phase-8 heads | backend `4e6eeba` (unpushed), panel `8031558`, patientApp `08ee0e3` |
| Panel tests before Phase 9 | 246 passing (256 after OPS-090's snapshot re-sync; 263 after OPS-091; **274** after OPS-092) |
| OpenAPI | 41 `/content/admin` paths → **42** with the OPS-090 audit path |

## §4 — Environment restoration & preflight

- Sandbox reset (3rd occurrence this session) wiped apt packages + node_modules: reinstalled PostgreSQL 17 + Redis + psql, recreated role `migrator/migrator` (SUPERUSER) and `salamat_preflight`, `migration:run` = 37/37, `npm ci` in both repos. Redis running for rate-limit/throttle tests.
- PG CHECKs verified via psql before any seed repair: `chk_users_role_allowed` (lowercase roles), `chk_data_export_jobs_status` ∈ {pending, sent, failed}.

## §5 — OPS-090 delivery & gates (admin article workspace)

**Backend (the ONE permitted additive surface):**
- `GET /content/admin/articles/:id/audit` — `auditTrail(articleId)` in `content-article.service.ts`: `findOneOrFail` then `SELECT id,action,performed_by,result,correlation_id,payload,created_at FROM audit.medical_audit_log WHERE entity_type='content.article' AND entity_id=$1 ORDER BY created_at DESC LIMIT 100`. Controller route under the class-level `@Roles(ADMIN)`; `ParseUUIDPipe`; 404 on unknown article. NO new entity/table/parallel API. Audit rows themselves are only ever written by the existing service (same-tx writes).
- OpenAPI path added; `openapi:lint` = **0 errors / 269 warnings**; `openapi:validate-paths` = PASS.
- New e2e `test/content-article-audit.e2e-spec.ts` (3 tests: trail contains create/update/`status:ready_for_review` newest-first; cross-article scope isolation; patient→403 + unknown→404) — **3/3 PASS**; teardown loops the 9 real link tables (`content_article_{topic,tag,source,condition,medication,symptom,health_goal,treatment_stage,journey}`) + article + audit rows + users.

**Panel (`10ce8e3`):**
- `/admin/content` list: server-side filters ONLY (status/topic_id/language + server sort/order/page/limit, limit≤50); truthful loading/empty/403/error; status chips; server pagination.
- `/admin/content/new` + `/admin/content/articles/:id`: editor strictly over `CreateArticleDto`/`UpdateArticleDto` (title/summary/body_markdown/cover_url/language/topic_ids/tag_ids/author_user_id). **No medical-review field exists in any DTO — no such input was invented** (roadmap mismatch documented in §9).
- Preview (§8.6): body rendered through **DOMPurify** (`dompurify@^3` added — justification: the roadmap mandates sanitized HTML preview; regex sanitizers are banned by standing rule; `sanitize.css` is a CSS reset, not a sanitizer). Test proves `<script>` is stripped.
- Lifecycle tab: buttons mirror the server transition map (DRAFT→[READY_FOR_REVIEW,ARCHIVED] … ARCHIVED→DRAFT); `POST :id/status {to,note?,safety_review?}` with the DTO-required safety-review checkbox for PUBLISHED/SCHEDULED; `POST :id/schedule {scheduled_at}` datetime dialog; quality-gate dry-run button (display-only). PUBLISHED/SCHEDULED render the edit-locked banner and disabled inputs (server rule surfaced).
- Audit tab (optional per roadmap): read-only trail (action/actor/time) from the new endpoint.
- React Query hooks: `useAdminArticles/useAdminArticle/useAdminArticleAudit/useAdminTopics/useAdminTags/useCreateAdminArticle/useUpdateAdminArticle/useChangeAdminArticleStatus/useScheduleAdminArticle/useAdminArticleQualityGate`.
- Tests: **10 new RTL tests** (mocked API; DTO-exact create payload; no-invented-field negative assertion; sanitizer; publish with `safety_review:true` + authoritative refetch ×2; 403 state; empty state; edit-lock).

## §6 — OPS-091 delivery & gates (taxonomy UI)

- `/admin/content/taxonomy`, 4 tabs: موضوع‌ها / برچسب‌ها / هدف‌های سلامت / مرحله‌های درمان — pure consumer of the existing routes; **NO content_topic schema change** (forbidden by the phase).
- Topics: create (`CreateTopicDto` slug≤128/name≤120/description≤500?/parent_id?), update (`UpdateTopicDto`; slug rendered read-only — it is not updatable server-side), delete with the server's refusal `{deleted:false,reason}` surfaced truthfully + authoritative refetch; system topics get no delete affordance.
- Tags / health-goals / treatment-stages: list+create ONLY (backend defines no update/delete routes — no dead buttons). Goal code input enforces the documented UPPER_SNAKE≤48 pattern before submit; the payload is sent exactly as the DTO defines.
- `GET taxonomy/limits` shown verbatim (display-only rule budgets).
- Tests: **7 new RTL tests** (DTO-exact payloads; refusal surfacing; slug immutability; empty states). Full panel suite after OPS-091: **263/263**; lint clean; build PASS. Commit `569f669`.

## §7 — OPS-092 delivery & gates (segments / journeys / campaigns)

- **Segments** `/admin/content/segments`: server-paged list (`enabled_only/page/per_page`); upsert dialog whose rule builder SERIALIZES the exact backend DSL — `{op:AND|OR,children}` / `{op:NOT,child}` / `{fact,value}` — via the pure serializer `audienceDsl.js` (unit-tested; the panel never evaluates rules; the fact vocabulary comes from `GET taxonomy/limits.facts_supported`); raw-JSON surface for the full DSL; server validator/estimate/throttles are the only authorities; estimate shown **verbatim, display-only**; `POST :id/estimate` recount button; delete refusal surfaced.
- **Journeys** `/admin/content/journeys`: list (server-capped ≤100 DESC); create (`CreateJourneyDto`); drawer with steps (`CreateJourneyStepDto` day_offset 0–365, title≤160, kind ∈ ARTICLE|ACTION|PRODUCT|TREATMENT|REMINDER|HEALTH_RECORD, sort_order 0–1000, article_id|target exactly-one helper) and server-gated `POST :id/publish` (refusal e.g. `JOURNEY_NEEDS_A_STEP` surfaced; authoritative refetch).
- **Campaigns** `/admin/content/campaigns`: server filters (status/placement)+pagination; create with `CreateCampaignDto` (status is NEVER sent — server creates DRAFT; test asserts the payload has no `status` key); drawer with `activation:{ready,blockers}` displayed, transition buttons from the server map (COMPLETED/CANCELED terminal → no buttons), `POST :id/status {status,note?}`, schedule dialog (`ScheduleCampaignDto` start/end/timezone→ISO), **REAL analytics** `GET :id/analytics` echoed verbatim (impressions/readers/clicks/dismissals; no derived or invented numbers; nothing claims delivery); `POST activation/run` sweep button.
- Tests: **11 new RTL tests**. Full panel suite: **274/274**; lint clean; build PASS. Commit `3a1b70f`.

## §8 — Role × surface matrix (proven)

| Surface | Server guard | Panel gate |
|---|---|---|
| `content/admin/*` (articles, audit, taxonomy, segments, journeys, campaigns) | class-level `@Roles(ADMIN)` on all three controllers (verified in source; **no `content.*` permission rows exist in the DB**) | `RequireRole roles={WORKSPACE_BY_KEY.admin.roles}` navigation-only |
| Patient calling `GET …/articles/:id/audit` | 403 (e2e-proven) | page renders the 403 state truthfully |
| Unknown article id | 404 (e2e-proven) | 404 state |

## §9 — Contract fidelity & deviations (all closed/documented)

1. **No `content.*` permission codes exist** (DB-verified). Documented deviation from the roadmap's permission assumption; server-side `@Roles(ADMIN)` is the authorization truth; panel gates navigation by role and never hides server authz failures.
2. **No medical-review DTO field exists** (roadmap mismatch): article lifecycle carries `safety_review` on status/schedule only. The editor deliberately has no medical-review input; nothing invented.
3. **`preview-as-user {user_id}`** is the eligibility preview (targeting QA), not an HTML render. The panel's preview renders the sanitized body client-side (§5); wiring the eligibility-preview endpoint into the UI was not part of the minimal surface and is noted, not faked.
4. **Legacy e2e repairs** (pre-existing failures, zero assertion changes; separate `fix(e2e)` commits `fc60deb`): content-platform/content-throttle seed role case (lowercase CHECK), account-lifecycle export-job status case, support-ticket-journey harness (lazy server + supertest wrap). All four green standalone; see §10.
5. **Cross-suite fixture leak (found & fixed, `fb3aeee`)**: support-ticket-journey left +2 dynamic patients per run — the only accumulating leak — which broke content-platform's DB-wide `count: 4` assertion on second combined runs. Teardown now removes its own rows FK-safely (TypeORM `DataSource.query` returns rows arrays directly — first attempt used the pg `{rows}` shape and failed; fixed + prettier-formatted `761b4db`). Remaining `verify-*` rows are content-platform's own FIXED-email `ON CONFLICT DO NOTHING` fixtures — stable, non-accumulating by design (proof: two consecutive combined runs both 96/96).
6. **DOMPurify dependency added** (justified above; pinned `^3`; no other deps touched).

## §10 — Test inventories (exact final numbers)

**Backend e2e (env prefix as established; `migration-baseline` always excluded — stale 15-vs-42 registry, pre-existing, §11):**
- `content-article-audit` (new): **3/3**.
- `content-platform`: **57/57** standalone on a patient-free DB (56/57 on a dirty DB — the one DB-wide absolute-count test, resolved by §9.5's leak fix and proven green in combined runs).
- Combined 6-suite run (article-audit, content-platform, content-throttle, account-lifecycle, support-ticket-journey, doctor-profile) on a FRESH DB: **96/96**; run again on run-1's leftovers: **96/96** (idempotent).
- Repaired legacy suites standalone: content-throttle **3/3**, account-lifecycle **12/12**, support-ticket-journey **15/15** (teardown delta now 0), doctor-profile **6/6**.

**Panel:** full suite **274/274** (incl. 28 new Phase-9 tests: 10 + 7 + 11); `npm run lint` = 0 problems; `npm run build` exit 0.

**Backend static:** tsc = **21 errors** (= baseline, 0 delta); `openapi:lint` 0/269; `openapi:validate-paths` PASS; `npm run build` exit 0.

## §11 — Known risks, carried debts & deferred items

1. **`migration-baseline` e2e stale** (expects 15 migrations; 37 now / 42 tables): pre-existing, always excluded from gates; needs its own registry-refresh step (recommend a follow-up task; NOT changed here).
2. **Push debt:** local heads ahead of origin — backend through `761b4db` (includes Phase-8's `4e6eeba`) and panel through `3a1b70f` are **unpushed**; per standing rule a FRESH per-request token from the owner is required (never stored/reused; revoke reminder after the push).
3. Unit-suite fail-set (75F) remains the documented pre-existing baseline (untouched, out of phase scope).
4. Backend `npm run lint` full-module count carries pre-existing debt (thousands of warnings/errors across untouched files); per-file verification showed the Phase-9 changed files introduce **zero** new lint errors (the two changed service/controller files actually went 3→0 error lines).

## §12 — Commits, heads & phase boundary — STOP

| Repo | Phase-9 chain (local) | Tree |
|---|---|---|
| `salamat_backend` | `fc60deb` fix(e2e) legacy suites → `749b592` feat(ops-090) audit endpoint → `fb3aeee` fix(e2e) support-ticket teardown → `761b4db` style(e2e) → this report commit | clean |
| `salamat_panel` | `10ce8e3` feat(ops-090) → `569f669` feat(ops-091) → `3a1b70f` feat(ops-092) | clean |
| `salamat_patientApp` | `08ee0e3` — untouched | clean |

Final message summary (statuses/commits/tests/deviations/deferred/verdict) delivered in chat in Persian. Per the standing rule: **STOP after Phase 9 — no Phase 10**.

---

**FINAL VERDICT: `PHASE 9 COMPLETE WITH DEFERRED ITEMS`**
