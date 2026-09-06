# Personalised Content Platform — Phase 1

Backend module `src/modules/content/`. Consumed by the mobile app (reader surface)
and by the existing admin panel (authoring surface). No Admin UI was touched in
this phase, and no website/public-blog surface exists here.

This document is the record the phase order demanded: **audit → architecture map →
reuse list → gap analysis → models → services → audience → ranking → slots →
journey → interactions → APIs → security → tests**. It also records what this
database *cannot* support, because an honest "not implemented, and here is why" is
worth more than a field that silently matches nobody.

---

## 1. Audit: what already existed

Read-only inspection of the entities and services the platform reuses (schema →
table → module that owns it):

| Concept asked for | Real source in YARA | Verdict |
|---|---|---|
| User, role, status, language, last login | `auth.users` (`UserRole`, `UserStatus`) | reuse |
| Patient profile, DOB, gender, onboarding | `user_profiles.patients` | reuse |
| Caregiver relation + permissions | `user_profiles.patient_caregivers` (`deleted_at`) | reuse |
| Medication catalogue | `medication.medications` (+ `medication_catalog`, `medication_categories`) | reuse |
| Conditions (catalogue) | `medication.medical_conditions` | reuse |
| Patient ↔ medication, patient ↔ condition | `medication.patient_medications` (`medication_id`, `condition_id`, `is_active`) | reuse |
| Treatment plans (dates) | `medication.medication_plans` (`plan_type`, `start_date`, `end_date`, cycle) | reuse |
| Adherence | `medication.medication_adherence` (`status`, `expected_at`, `taken_at`) and `medication.medication_intake_logs` | reuse |
| Refill / purchase signal | `pharmacy.refill_requests` | reuse |
| Symptoms | `symptom.symptoms` + `symptom.symptom_logs` + `symptom.symptom_log_items` (`log_id`,`symptom_id`) | reuse |
| Products / store / stock | `pharmacy.pharmacies`, `pharmacy.pharmacy_inventory` | reuse |
| Health-record definitions (for slots) | `measurement.definitions` | reuse |
| Profile completion % | `userProfile` module: `ProfileCompletionService` | reuse |
| Audit trail | `audit.medical_audit_log` via `AuditService` | reuse |
| Rate limiting | `ThrottlerModule` (60 s / 100) + `@Throttle` | reuse |
| Idempotency | `public.api_idempotency_keys` + `IdempotencyMiddleware` | reuse (opt-in per route list) |
| Request correlation | `RequestIdMiddleware`, `DbContextMiddleware` | reuse |

Explicitly checked and **not present** (this is what shaped §3):

* no `city`/address column anywhere (`auth.users`, `user_profiles.patients`);
* no doctor entity at all — only `UserRole.DOCTOR`, no profile/specialty table;
* no `type`/category column on `pharmacy.pharmacies`;
* no per-patient health-goal table (goals exist only as a *content* taxonomy);
* no treatment-stage column (only plan dates, from which a stage is derived);
* no price, margin, revenue or order table — `pharmacy_inventory` carries stock
  counts and `low_stock_threshold` only;
* `tracking.patient_symptoms.symptom_name` is free text (legacy) — deliberately
  **not** used; the `symptom_log_items` join is the id-linked path.

## 2. Architecture map

```
                       ┌──────────────────────────────────────────────┐
  Admin panel ───────► │ controllers/content-admin.controller.ts      │  @Roles(ADMIN)
                       │  articles · workflow · rules · slots ·       │
                       │  products · journeys · taxonomy · preview    │
                       └───────────────┬──────────────────────────────┘
                                       │ same services, no second code path
  Mobile app ─────────► ┌──────────────▼─────────────────────────────┐
                        │ controllers/content.controller.ts          │  reader RBAC
                        │  /content/for-me · /content/articles/:id · │
                        │  save/hide/less-like/feedback · settings · │
                        │  journeys                                   │
                        └──────────────┬─────────────────────────────┘
                                       │
   ┌───────────────────────────────────┼──────────────────────────────────────┐
   │                                   ▼                                      │
   │   ContentFeedService  = candidate → eligibility → exclusion → score      │
   │                          → diversity → frequency cap → page              │
   │                                                                        │
   │   ContentArticleService      status machine + quality gate + audit       │
   │   ContentAudienceRuleService rule DSL validation, id existence, estimate │
   │   ContentEligibilityService  per-reader INCLUDE/EXCLUDE decision (pure)  │
   │   ContentAudienceSubjectService  reads the reader's real rows            │
   │   ContentQualityGateService      publish-blocking rules (pure)           │
   │   ContentRankingService          weights, components, diversity, caps    │
   │   ContentSlotService             placements, targets, fallbacks          │
   │   ContentProductService          medication link + live stock eligibility │
   │   ContentInteractionService      deduped signals                         │
   │   ContentPreferenceService       save / hide / less-like / settings      │
   │   ContentJourneyService          journeys, steps, enrolment, progress   │
   │   ContentTaxonomyService         topics, tags, goals, stages, limits     │
   │   ContentPublicationScheduler    @Cron sweep + admin force-run endpoint  │
   └──────────────────────────────────────────────────────────────────────────┘
                                       │
              rules/: one fact registry drives BOTH the pure evaluator
                     (per reader) and the SQL compiler (audience estimate)
```

One schema (`content`), ten tables of content data, one table per concern in the
list above. Nothing in `content` duplicates a clinical fact: it stores *links by id*
to the tables that own them.

## 3. Audience facts: implemented, derived, and refused

`rules/audience-rule.types.ts` + `enums/audience-fact.enum.ts` are the single
registry. A fact is supported only if a real column or join answers it.

**Implemented directly** — `ROLE`, `ACCOUNT_STATUS`, `AGE` (from
`patients.date_of_birth`), `GENDER`, `CONDITION` (via `patient_medications.condition_id`),
`MEDICATION`, `SYMPTOM` (via `symptom_log_items`), `ADHERENCE` (aggregate over
`medication_adherence` within a window), `HAS_ACTIVE_MEDICATION`,
`HAS_ACTIVE_TREATMENT` (active plans), `CAREGIVER_STATUS` (`patient_caregivers`),
`PROFILE_COMPLETION` (through `ProfileCompletionService`'s own rule table, so a
rule and the profile screen can never disagree), `LAST_ACTIVITY`
(`users.last_login`), `REFILL_REQUEST` (recent `pharmacy.refill_requests`; this is
the honest stand-in for "recently purchased", because no purchase table exists),
`CONTENT_ENGAGED`, `CONTENT_SAVED_TOPIC`, `CONTENT_LESS_LIKE`, `JOURNEY_ENROLLED`.

**Derived, and labelled as derived** — `TREATMENT_STAGE` is projected from
`medication_plans` dates (`INITIATION` started ≤14 days ago, `TAPERING` ends ≤14
days out, else `MAINTENANCE`, `NONE` with no active plan). The estimate snapshot
records that it is a projection; it is a targeting aid, never a clinical statement.

**Refused by the validator with an explicit reason** (`UNSUPPORTED_FACTS`, and the
same verdict is served to the admin panel at
`GET /content/admin/taxonomy/limits`):

| Fact | Why it is not implemented |
|---|---|
| `CITY` | No city/address column on users or patients. Targeting by city would be a rule that silently matches nobody. |
| `DOCTOR_SPECIALTY` | There is no doctor profile entity in this schema at all — only a role enum value. |
| `PHARMACY_TYPE` | `pharmacy.pharmacies` has no type/category column. |
| `HEALTH_GOAL` (as a reader predicate) | No per-patient goal rows exist. Health goals are implemented **only** as a content-side taxonomy (`ContentHealthGoal`) for classification and editorial boosts; they cannot be matched against a reader. |

An admin therefore never sees a control that cannot work: writing one of those
facts returns `400` with the reason, and the reason stays true because it is
generated from the same list the evaluator reads.

## 4. Models (all `{ schema: 'content' }`, project `synchronize` — no migrations)

`content_topic`, `content_tag`, `content_health_goal`, `content_treatment_stage`
(taxonomy, editable); `content_article` (+ `content_article_source`);
`content_article_topic|tag|condition|medication|symptom|health_goal|treatment_stage`
(seven link tables sharing `ContentArticleLinkBase`, each with `weight` and, for
topics, `is_primary`); `content_audience_rule`; `content_action`,
`content_action_slot`; `content_product`; `content_journey`,
`content_journey_step`, `content_article_journey`, `content_journey_enrollment`,
`content_journey_progress`; `content_interaction`; `content_user_preference`,
`content_user_settings`; `content_ranking_config`.

**Documented naming deviation from the brief.** The spec listed
`ContentAudienceRule` and `ContentExclusionRule` as two concepts. They are one
table, `content_audience_rule`, discriminated by `effect: INCLUDE | EXCLUDE`, with
`reason` **required** for exclusions (validated at write time). Two tables would
have duplicated the rule DSL, the estimator and the priority column, and would
make "exclusion beats inclusion" a cross-table ordering problem instead of one
deterministic pass in `ContentEligibilityService`.

## 5. The rule DSL

`rules/audience-rule.types.ts` defines the tree:

```
{ op: 'AND' | 'OR', children: [...] } | { op: 'NOT', child: {...} }
| { fact: <supported fact>, value: <per-fact payload> }
```

* ids only — every `ids[]`/`*_id` is validated against the table that owns it
  (`assertIdsExist` over medications, conditions, symptoms, topics, journeys), so
  `{ "ids": ["Aspirin"] }` is rejected at write time;
* structural budget: depth 6, 12 children per group, 24 predicates per rule
  (the estimate endpoint compiles these into SQL, so an unbounded tree would be a
  denial-of-service lever);
* no SQL, no expressions, no free text — the compiler in
  `rules/rule-sql-compiler.ts` is the only thing that turns a rule into a query,
  and it emits parameterised fragments with bound lists;
* `rules/rule-evaluator.ts` answers the same tree for one reader. One registry,
  two consumers: the feed and the audience estimate cannot drift.

Audience estimation (`ContentAudienceEstimateService`) returns
`{ estimated_count, breakdown_by_role, warnings, evaluated_at }`, computed with
real SQL over `auth.users` + `user_profiles.patients` joined to the content tables.
`warnings` covers zero-audience and too-small segments. It never returns ids: no
phone-number or user-list export exists anywhere in this module.

## 6. Personalisation pipeline

`ContentFeedService.forUser` runs, in this order, in the backend:

1. **candidates** — published (or, for an admin preview, the states an editor is
   allowed to see), `published_at <= now`, capped window of 120, reader's
   preferred language with a documented fallback to the whole pool so a language
   mismatch shows content rather than an empty screen;
2. **exclusions the reader asked for** — hidden and less-like articles leave the
   candidate set before any rule is consulted;
3. **eligibility** — INCLUDE must match (or the article is untargeted
   `EDITORIAL`), EXCLUDE always wins;
4. **scoring** — `ContentRankingService.score` with weights from
   `content_ranking_config` or the central defaults: health relevance first
   (medication 0.5, condition 0.3, symptom 0.2 inside the health component),
   then adherence need, behaviour, topic affinity, caregiver, profile completion,
   recency, and product **last**;
5. **diversity** — at most `diversity_max_per_topic` (default 2) cards per topic;
6. **frequency capping** — from real impressions today, per article and per day,
   with the reader's own caps from `content_user_settings`;
7. **page cut** — last, so a request for five cards returns five cards that passed
   everything.

Commercial restraint is a rule with a number in it: `PRODUCT_WEIGHT_CAP = 0.05`,
and the effective product weight is additionally `min(product, health / 5)`; the
product *component* is forced to `0` when the article shares no health context with
the reader (`HEALTH_GATE_FOR_PRODUCT`). There is no price, margin or revenue input
in the scorer, because no such column exists — if commerce data is added later it
has to pass through this file, which is where the guardrail lives.

`reason_codes` are enum values (`MEDICATION_RELEVANT`, `CONDITION_RELEVANT`,
`SYMPTOM_RELEVANT`, `TREATMENT_STAGE_RELEVANT`, `HEALTH_GOAL_RELEVANT`,
`ADHERENCE_SUPPORT`, `BEHAVIOR_RELEVANT`, `CAREGIVER_RELEVANT`,
`PROFILE_COMPLETION`, `EDITORIAL`, `DISCOVERY`). **No Persian UI strings exist in
this module** — the app owns the copy for a code.

Personalisation opt-out is real: `content_user_settings.personalization_enabled`
is passed to the scorer, which zeroes every personal component and returns
`[DISCOVERY]`.

## 7. Slots, products, journeys, interactions

* **Slots** — max `MAX_ACTIVE_SLOTS_PER_ARTICLE = 3` enabled per article; kinds
  `PRODUCT | ACTION | JOURNEY | TREATMENT | REMINDER | HEALTH_RECORD | PROFILE |
  CUSTOM_CONTENT | NONE`; positions `AFTER_INTRO | MID_ARTICLE | END` with an
  order; each slot has a target validated **per kind** (`PRODUCT` needs a real
  `medication_id`, `JOURNEY` a journey id, `HEALTH_RECORD` a
  `measurement.definitions` id, `CUSTOM_CONTENT` a title), a `display_condition`
  that is a rule tree (not SQL, not free text), an optional fallback action whose
  kind must be in `CONTENT_FALLBACK_ACTIONS`, and `required`.
  `resolveForReader` decides eligibility and fallback **server-side** and reports
  `fallback_used` + `fallback_reason` (`DISPLAY_CONDITION`, `PRODUCT_UNAVAILABLE`,
  `ACTION_DISABLED`), so the app never has to guess whether an offer is still good.
* **Products** — `content_product` links an article to a real
  `medication.medications` id; eligibility is recomputed from
  `pharmacy.pharmacy_inventory` (`total_stock - reserved_stock > 0` at an active
  pharmacy). Stock is a **filter**, never a ranking input. No cart, no payment, no
  order model was invented. A required product slot with nothing eligible behind it
  blocks publishing.
* **Journeys** — first-class `content_journey` + `content_journey_step`
  (`day_offset` + `sort_order`, targets: article/action/product/treatment/reminder/
  health record), attachable to any number of articles via
  `content_article_journey`. Reader progress is `content_journey_enrollment`
  (`anchor_date`) + `content_journey_progress` (`on_schedule` computed from the
  stored anchor, never from a client-supplied day). Starting is idempotent.
* **Interactions** — `IMPRESSION, OPEN, READ, SAVE, UNSAVE, HELPFUL, NOT_HELPFUL,
  LESS_LIKE_THIS, PRODUCT_CLICK, ACTION_CLICK, JOURNEY_START, JOURNEY_STEP_COMPLETE`.
  A computed `dedupe_key` + `UQ_content_interaction_dedupe` unique index fold
  repeats: stateful kinds keep one row per reader+target, counted kinds one row per
  day, with `count` incremented and a lost unique-index race folded into the row
  that won (a retry never becomes "the reader liked this 40 times"). There is
  deliberately **no free-text column**: an analytics stream that can carry prose
  eventually carries a symptom description next to clinical data. Non-admins can
  only record against published articles, so the table cannot be used to probe
  which drafts exist.

## 8. Publish quality gate

`ContentQualityGateService.evaluate` returns `{ can_publish, blocking, warnings }`.

Blocking: title, summary (≥20 chars), body (≥120 chars), language, author, main
topic or at least one topic link, at least one source with a title, at least one
health-context link, `SAFETY_REVIEW_REQUIRED` when the article links a medication
(or its title/summary mentions one) without `safety_reviewed_at`,
`SLOT_LIMIT_3`, `REQUIRED_SLOT_HAS_NO_TARGET:<id>`,
`REQUIRED_PRODUCT_NOT_ELIGIBLE:<id>`.

Warnings (advisory by design — a warning that blocks gets filled with filler):
health goal, treatment stage, CTA slot, product, journey, cover, reading time,
`AUDIENCE_UNTARGETED`, `AUDIENCE_EMPTY`.

The gate runs inside `ContentArticleService.changeStatus`, i.e. inside the same
transaction boundary as the status write, so no caller — admin panel, cron sweep,
future import script — can publish around it. `POST /content/admin/articles/:id/quality-gate`
exposes it read-only.

## 9. APIs

Reader (tag `content`, guarded by `JwtAccessGuard` + `RolesGuard`,
`@Roles(PATIENT, CAREGIVER, ADMIN)`): `GET /content/for-me` (page/limit clamped to
3–7, default 5, with `page`/`limit`/`has_more`/`candidate_count`/`excluded_count`/
`blocked_count`), `GET /content/articles`, `GET /content/articles/:id` (detail with
topics, author, sources, resolved slots, products, journey, `why_this`,
`allowed_interactions`, `reader_state`), `POST /content/articles/:id/{impression,
interaction,save,unsave,hide,less-like-this,feedback}`, `GET /content/saved`,
`GET|POST /content/settings`, `GET /content/journeys/active`,
`POST /content/journeys/:id/start`, `POST /content/journeys/progress`.

Admin (tag `content-admin`, `@Roles(UserRole.ADMIN)` at class level): article CRUD,
list with filters/sort/pagination, `:id/status`, `:id/schedule`,
`:id/quality-gate`, `publications/run`, audience rule upsert/list/delete,
`audience-rules/estimate` (+ per-article estimate), `articles/:id/preview-as-user`,
slots, actions, products, taxonomy (topics/tags/goals/stages + `taxonomy/limits`),
journeys (create/steps/publish/list/detail), `articles/:id/analytics`.

Thin controllers: no business rule is expressed in a controller. DTOs use
class-validator with explicit limits, and the mutation bodies carry ids and
vocabulary codes only. Paths/methods are mirrored in
`openapi/openapi-v1.yaml` (`npm run openapi:check` reports 0 errors and no new
route mismatch).

## 10. Security, RBAC, audit

* Every route is authenticated; every admin route is `@Roles(UserRole.ADMIN)`
  (asserted in `controllers/content-authorization.foundation.spec.ts`, which walks
  the handler list rather than trusting one decorator).
* Reader routes take the user id from the token, never from a query string. A
  reader outside an article's audience gets `404`, not `403` — the existence of
  targeted content is itself the secret.
* Segment querying: estimates return counts and per-role breakdowns only, throttled
  (`@Throttle 12/60s`) on both estimate routes; preview-as-user returns the verdict,
  rule ids and reason labels — never the reader's clinical values. No route returns
  a phone number, a user id list, or any export shape.
* `AuditService` records article create/update/status/publish/schedule/archive,
  audience-rule create/update/delete, slot and product mapping changes and journey
  edits, with the ids that explain them and no clinical payload. Reader preference
  writes are **deliberately not** mirrored into the audit log (see the note in
  `content-preference.service.ts`: an admin-readable trail is the wrong place for
  "this patient hid the article about X").
* Scheduled publishing keeps an accountable human: `scheduled_by_user_id` is set
  when a schedule is created, and the cron sweep audits as that user. An article
  scheduled before that column existed is skipped with
  `SCHEDULE_AUTHOR_UNKNOWN` rather than attributed to an invented system user.

## 11. Tests

`src/modules/content/**/*.foundation.spec.ts` — 13 suites, 104 tests, **no database
required** (they construct the services with repository doubles, the established
project pattern), covering: the status machine; the rule validator (unsupported
facts, id-vs-text, budget, empty tree, unknown operator); the evaluator (age,
adherence null-safety, derived stage); eligibility (exclusion beats inclusion,
untargeted = editorial, disabled rule); the quality gate (each blocking rule, each
warning, required product slot); ranking (product cap, health gate, cooling,
opt-out zeroes personal components, diversity, frequency cap); slots (max 3,
per-kind target validation, invalid fallback, invalid display condition);
interactions (dedupe keys, fold-in, unique-race fold-in, impression counting);
preferences (less-like cools topics with TTL, reason vocabulary per kind, cap
validation); journeys (target/day/kind validation, idempotent start, ownership,
on_schedule); article lifecycle (slug clash, author existence, locked-for-edit,
illegal transition, gate refusal with no write and no audit, publish stamp,
schedule author); the feed pipeline order (excluded-before-scored, blocked removed
before rules are consulted, page clamping, personalisation pass-through);
controller authorization metadata.

Regression note: the suite found and fixed a real bug — `feedback()` wrote reason
codes (`helpful`, `not_helpful`, `too_long`, …) that `set()` rejected because the
vocabulary only covered less-like rows, which would have made every feedback call a
`400`. Reason vocabularies are now per kind.

Database-bound behaviour (audience estimates, stock eligibility, `synchronize`
column shapes) is exercised only where the tables exist; there is no mock standing
in for them in a production path.

## 12. Deliberately not built in this phase

Website and public blog; SEO; any public/unauthenticated article API; AI/ML
recommendation or a "smart assistant"; payments, subscriptions, carts, orders;
price/margin-aware ranking (no such column exists); analytics dashboards beyond
per-article counts; native mobile UI; admin UI changes; notification delivery
changes; a migration file (the project runs `synchronize`).

The extension points those features need are already in place: ranking weights and
diversity/decay live in `content_ranking_config`; a new audience fact is one
registry entry plus one evaluator case and one compiler case; a new slot kind is
one enum value plus its target requirement; journeys already own their progress
model; interactions are append-only and deduped so a future model can train on
them without a schema change.

## 13. Known limits of this phase (not gaps to hide)

* `TREATMENT_STAGE` and `REFILL_REQUEST` are **derived/stand-in** signals, labelled
  as such in code and in the estimate warnings; they must not be presented to a
  reader as clinical truth.
* The candidate window is a recency cap (120 articles) rather than a full-corpus
  scan; it becomes a real recall problem past a few hundred published articles,
  at which point the answer is a materialised ranking table, not a bigger `take`.
* Audience estimates are exact counts computed on demand and are therefore
  throttled; there is no cached segment-membership table yet.
* The `content` schema is created by `synchronize`; a production rollout still owes
  a reviewed migration for the same shape (project convention: `synchronize` is
  authoritative here, so no decorative migration was fabricated).

---

# Phase 2 — the same engines, reused

Phase 1 built the content platform's decision machinery. Phase 2 makes it a
platform rather than a feature: the audience engine stopped belonging to articles,
so a segment and a campaign ask it the same question an article asks, and the feed,
the reader surface and the campaign surface are all served by one implementation of
eligibility, ranking, slots and interactions.

## 14. One audience engine, three subjects

`content_audience_rule` is keyed by `(subject_type, subject_id)` with
`effect IN ('INCLUDE','EXCLUDE')`. `subject_type` is `CONTENT_ARTICLE` or
`CAMPAIGN` today. Nothing about the rule engine mentions either of them: the
validator, the evaluator, the SQL compiler, the estimate and the composition order
are all in `rules/` and take a node plus a subject.

Composition is one function, `composeAudienceRules({ own, segment, origin })`:

```
exclusions before inclusions → priority ASC → id ASC
```

and it is called from the article path, the campaign path and the admin preview
path. A campaign that sorted its rules differently from an article would be a second
audience engine wearing the first one's name, so `audience-rule.composition` has a
test that asserts the two orders agree.

What a subject's audience is made of:

| Subject | Own rules | Inherited | Effective audience |
| --- | --- | --- | --- |
| Article | `CONTENT_ARTICLE` rows | its `segment_id` row's rule | composed list |
| Campaign | `CAMPAIGN` rows | its `segment_id` row's rule | composed list |
| Segment | n/a — it *is* the rule | n/a | one rule node |

The engine is read in batches (`listForSubjects`, `effectiveMapForArticles`) so a
feed page costs one rule query and one segment query, whatever the page size.

## 15. Segments (`content_segment`)

A segment is a saved audience definition: slug, name, purpose, one rule node, an
enabled flag, and the last estimate snapshot (`last_estimate_count`,
`last_estimate_breakdown`, `last_estimate_at`).

* The rule is validated and costed before the row is written, and the audit entry
  carries the aggregate count and the query complexity — never a member list.
* Deleting a segment that an article or a campaign still points at is refused
  (`CONTENT_SEGMENT_IN_USE`, with the counts). A dangling reference would turn
  targeted content into untargeted content silently, which is the one failure a
  safety exclusion must not allow.
* `POST /content/admin/segments/{id}/estimate` recomputes against today's data and
  refreshes the snapshot as a side effect, so a list view cannot show a stale
  number next to a fresh answer.
* There is no export, no member listing and no bulk-send hook. A segment answers
  "how many" and "does this reader match", nothing else.

## 16. Campaigns (`content_campaign`)

A campaign is a placement decision over existing content, not a messaging system.

State machine (backend-enforced, `CONTENT_CAMPAIGN_TRANSITIONS`):

```
DRAFT → READY | CANCELED
READY → SCHEDULED | ACTIVE | CANCELED
SCHEDULED → ACTIVE | PAUSED | CANCELED
ACTIVE → PAUSED | COMPLETED | CANCELED
PAUSED → ACTIVE | COMPLETED | CANCELED
COMPLETED, CANCELED → (terminal, read-only)
```

Rules that keep it honest:

* `status` in a create or update body is **refused**, not ignored:
  `CAMPAIGN_STATUS_ON_CREATE_FORBIDDEN` / `CAMPAIGN_STATUS_IMMUTABLE_VIA_UPDATE`.
  The status endpoint is the only way in, and the one gate that guards it.
* Every move into READY, SCHEDULED or ACTIVE runs `activationBlockers()` in the same
  request: audience defined and including at least one live rule, objective
  recorded, content published and inside its window, window not closed, channel
  launchable, CTA enabled and resolvable, and no product CTA
  (`CAMPAIGN_PRODUCT_CTA_NOT_SUPPORTED` — product eligibility needs the inventory
  check the campaign path does not run, so it is refused rather than approximated).
  A refusal answers 409 with the blocking codes in `details`, and the detail
  endpoint returns that same list as `activation: { ready, blockers }` so the panel
  cannot show a green light the server will refuse.
* Activation is a transaction: status, `activated_at`/`activated_by_user_id`, the
  status note and the audit row commit together.
* The scheduler pass (`@Cron(EVERY_10_MINUTES)`, plus
  `POST /content/admin/campaigns/activation/run`) uses `changeStatus` — the same
  gate — so a queue entry is not an approval. Campaigns the gate refuses stay put
  and are reported with their blockers.
* The reader path is fail-closed. A live campaign whose rules were deleted shows to
  nobody; the campaign's own article is re-checked against *its* audience, so a
  content-level exclusion beats a campaign; a per-day per-user cap is measured from
  recorded impressions; a dismissal is stateful.
* Channel is `IN_APP` only. `SMS`/`PUSH`/`EMAIL` are rejected at the DTO because no
  provider exists here, and a campaign that silently never sends is worse than one
  that cannot be created.
* Analytics are counted facts (impressions, clicks, dismissals, click-through per
  reader, by surface) plus the audience estimate. There is no delivered/sent number
  because nothing was sent.

## 17. Ranking configuration, feed policy and the commercial guardrail

`content_ranking_config` (scope `GLOBAL`) now carries the whole feed policy: weights,
`diversity_max_per_topic`, `diversity_max_per_content_type`, `max_active_slots`,
`seen_cooldown_days`, `suppression_days`, `recency_half_life_days`.

* `GET /content/admin/ranking-config` returns the stored row *and* the effective
  numbers, the product weight cap, the slot-limit bounds and a note;
  `POST` writes them, refusing out-of-bounds values instead of clamping them
  silently. The service owns the audit entry — the controller no longer passes an
  auditor in, so a future caller cannot forget to.
* Priority order is unchanged and is not configurable: health and safety
  eligibility, then user need, then content relevance, then product, then
  commercial. The product weight is additionally clamped to
  `min(product, PRODUCT_WEIGHT_CAP, health / 5)` and forced to zero when the reader
  has no health overlap with the article, so no config edit can turn the feed into
  a shop window.
* Diversity runs on three axes (topic, content type, journey action) and an axis set
  to `0` means "off", never "hide everything". Recent exposure holds an already-read
  article back for `seen_cooldown_days` unless nothing else is left.
* `GET /content/for-me` echoes the thresholds it applied in `policy`, so a support
  answer does not need access to the code.

## 18. Slots, products and the campaign CTA

Action slots are unchanged in shape and one thing in size: the per-article limit is
read from the ranking config (`max_active_slots`, bounds 1–10) instead of a constant,
and the quality gate's slot-count check is generated from that value
(`SLOT_LIMIT_<n>`), so the gate and the storage cannot disagree.

A campaign's CTA resolves through `ContentSlotService.resolveActionForReader`, which
means it gets condition checks, eligibility, fallback and a fallback reason exactly
like an article slot. `GET /content/campaigns/for-me` ships that resolved action; the
app never decides whether an action qualified.

## 19. Phase 2 API surface

60 `/content` paths, 80 documented operations, all of them mounted (the spec and the
router agree exactly; `npm run openapi:check` compares them).

| Area | Routes |
| --- | --- |
| Segments | `GET/POST content/admin/segments`, `GET/DELETE content/admin/segments/:id`, `POST content/admin/segments/:id/estimate` |
| Campaign admin | `GET/POST content/admin/campaigns`, `GET/POST content/admin/campaigns/:id`, `POST …/{status,schedule,audience-rules,audience-estimate,preview-as-user}`, `GET …/:id/analytics`, `POST content/admin/campaigns/activation/run` |
| Campaign reader | `GET content/campaigns/for-me`, `POST content/campaigns/:id/{impression,interaction}` |
| Rule builder | `POST content/admin/audience-rules/validate` (structure, budget, id resolution; nothing written) |
| Ranking | `GET/POST content/admin/ranking-config` |
| Reader preferences | `GET/PUT content/preferences` |

Reader-scoped routes take the actor from the access token; the only routes that may
name another reader are the two admin `preview-as-user` endpoints, and both are
ADMIN-guarded, uuid-validated, verdict-only, and audited where the response is
sensitive.

## 20. Phase 2 tests, and what this phase still does not do

19 content suites and 172 tests, all runnable without a database: campaign state
machine and activation gate, activation sweep, reader fail-closed behaviour,
segment validation/snapshot/in-use refusal, audience-rule subject polymorphism and
id resolution, composition order and complexity budget, feed item contract, plus
`content-platform.security.foundation.spec.ts`, which asserts eleven properties
across the five controllers (no anonymous route, admin-only admin surface, reader
writes scoped to the token, no free-text SQL, no PII in aggregates, throttles on the
enumerable routes, idempotency registered, thin controllers, no UI copy or random
data in the backend).

Not built, on purpose: any delivery provider (SMS/push/email), audience member
export, marketing automation or journeys triggered by a campaign, per-person
analytics, and a product CTA on a campaign. Each is absent because the data or the
integration it would report on does not exist in this backend, and a placeholder
here would be a promise the mobile app would eventually make to a user.
