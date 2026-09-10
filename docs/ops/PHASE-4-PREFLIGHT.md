# PHASE-4 PREFLIGHT REPORT (OPS-040…047 — Support Backend + Security)

Inspected 2026-09-10 against the repositories at `salamat_backend@10141ba` (Phase-3 final + report), `salamat_panel@dfc8b31`. Every claim below was verified in code/DB; where the roadmap and repository disagree it is marked **MISMATCH**. Infrastructure note: the sandbox was restored fresh this session — PG17 (port 55432) and Redis were reinstalled and `salamat_application` was rebuilt deterministically by running all 25 committed migrations (migration count verified 25; the previous dev-row contents are not reproducible, and the communication tables contained 0 rows before rebuild — backfill surface is empty).

## A. Existing communication entities

- `src/entities/communication/chat-conversation.entity.ts` — EXACTLY 4 columns: `conversation_id` (PK uuid), `type` varchar(50) **free-form, no CHECK, no default**, `created_at`; index on `type`.
- `chat-message.entity.ts` — `message_id` PK, `conversation_id` FK→conversations CASCADE, `sender_id` FK→auth.users CASCADE (**NOT nullable** — a message always has a sender), `content` text, `message_type` varchar(50) default 'text', `sent_at` default now(), `read_at` nullable; indexes conversation_id, sender_id, sent_at.
- `conversation-participant.entity.ts` — composite PK (conversation_id, user_id), `joined_at`; FKs CASCADE both.
- `src/modules/communication/` — `CommunicationService` and `CommunicationController` are **EMPTY stubs** (no routes, no logic). `communication.entity.ts` (module-local) is a separate legacy entity unrelated to the chat tables. The communication module is registered but effectively dormant → the Support domain can be built in a NEW domain module reusing these entities without breaking anything (zero production consumers of the chat tables: only data-source.ts and the baseline migration reference them).

## B. Database schema (verified after deterministic rebuild)

- Schema `communication`: the 3 tables above, **0 rows** in each. FKs: messages→conversations (CASCADE), messages→users (CASCADE), participants both CASCADE.
- No constraints on `type`/`message_type`/status semantics; no support tables anywhere; no `support_%` tables (checked).
- `salamat_application` = 25 migrations applied (…0000 admin overview … 1791000000004 orgs.read).

## C. Existing authorization (locked, Phase 1–3)

- `PermissionGuard` + `@Permissions(...)` (ALL-required) + fail-closed live `PermissionsService.loadForUser` — the ONLY sanctioned gate style for operational surfaces (OPS-011/016 convention: **permission-only**, role is never enough).
- `OrganizationContextService` (OPS-012): `getActiveOrganizations(userId)` — membership counts iff `status='active' AND ended_at IS NULL`; `getActiveOrganizationsByKind(userId, 'support_team')` exists.
- **Supervisor model (verbatim from repo):** `ORGANIZATION_ROLE_VOCABULARY.support_team = ['agent','supervisor','admin']`; `organization_member.role_in_org` CHECK includes those values. Supervisor = **organization membership role**, exactly as the Phase-4 brief anticipates. **NO `support_supervisor` auth role exists** (role CHECK: admin/caregiver/doctor/patient/pharmacist/support) and per OPS-004 decision #6 none may be invented.
- OPS-015 `AuthorizationPolicyService.requireView`: L2 needs `access_reason` + active connection; **no admin bypass**; every decision audited. Support MUST NOT bypass it (no L3 anywhere in Phase 4).
- Role CHECK on `auth.users.role` includes `'support'` — the account role exists; its powers come only from permissions + membership.

## D. Existing audit

- `AuditService.log(params)` — single insert via `auditRepo.save(...)`, supports additive optional `result/correlationId/ip/organizationId` (OPS-033). **Cannot currently join a caller's transaction** → OPS-042 requires an ADDITIVE refactor: optional `entityManager?: EntityManager` (when provided: `manager.getRepository(MedicalAuditLog).save(...)`), leaving all existing callers untouched.
- `audit.medical_audit_log` already has nullable `organization_id/correlation_id/result/ip` + masked payload helpers from OPS-033. Content-domain anti-pattern to avoid: the content platform's article flow historically logged audit **outside** the mutation transaction (ARCHITECTURE.md calls this out as the thing to fix, not copy). OPS-042 mandates same-transaction audit.

## E. Existing notifications

- `Notification.type` is a **PG enum** `notification.notifications_type_enum` (REMINDER/ESCALATION/SYSTEM/MARKETING) + CHECK `CHK_notification_patient_or_system` (`patient_id IS NOT NULL OR type IN ('SYSTEM','MARKETING')`) — adding `SUPPORT` requires BOTH the ALTER TYPE and the CHECK update; the CHECK update cannot be in the same transaction as the ADD VALUE (PG "unsafe use of new value") → two migrations (value-add; then CHECK + template seeds). Down() for ADD VALUE = documented type-rebuild (enum values cannot be dropped in PG).
- `NotificationCreatorService.create(dto)` — validates, resolves actor/subject, enforces `idempotency_key` uniqueness (entity column + unique), template resolution via `NotificationTemplate` (name/subject/body_template/channels), hands to queue → dispatcher → providers. **This is the only sanctioned insertion path** (OPS-045/046 must not hand-insert).
- `NotificationDedupService` — in-memory TTL duplicate cache (`isDuplicate(key, ttl=60s)`).
- Providers: `emailProvider` uses the injected MAIL_TRANSPORT (real SMTP only when configured); push/SMS providers exist as infrastructure with the dispatcher recording per-provider attempt logs — **push/SMS delivery must not be claimed** for Support notifications (templates will be in_app-scoped; truthfulness preserved).
- Templates seeded historically by migrations (baseline pattern: INSERT INTO notification.notification_templates).

## F. Existing idempotency

- `IdempotencyMiddleware` (`src/modules/security/middleware/`): no-op WITHOUT the header; with header: replay stored `response` JSON if a row exists, else wrap `res.json` to persist `{key, user_id, endpoint, response}` into `public.api_idempotency_keys`. Storage = that table (ONE mechanism — no second storage allowed).
- Scoped in `app.module.ts` with explicit `{ path, method }` routes using `/(.*)` regex-style paths (path-to-regexp v8 comment warns against legacy wildcards). Support adds `support/(.*)` in the same style.

## G. Existing throttling

- `ThrottlerModule.forRoot([...])` global (100/60s) + `ThrottlerGuard` APP_GUARD; explicit per-route overrides follow `@Throttle({ default: { limit, ttl } })` (account-data 3–10/min, connections 5/min). In-memory storage (single-node). Support mutations will follow the same convention with documented numbers.

## H. Lifecycle reference (OPS-042)

- `PrescriptionStateMachineService`: constants-driven (`PRESCRIPTION_TRANSITIONS` map + terminal list live on the ENTITY), non-mutating `assertTransition` (400 on illegal), persistence via `UPDATE ... WHERE id=:id AND status=:current` → 0 rows ⇒ concurrency conflict. Foundation spec `prescriptionEntity.foundation.spec.ts` = the structural-test model (every status has an entry; terminal ⇒ empty; transitions point to defined statuses; metadata/defaults checks).
- **MISMATCH (resolved by Decision log):** prescriptions have hard-terminal states; Support requires explicit reopen from RESOLVED/CLOSED (Decision #3: allowed up to **7 days**). Modeling: RESOLVED → {CLOSED, OPEN(reopen)}, CLOSED → {OPEN(reopen)}; the reopen transition is explicit, window- and permission-gated in the service; no other outgoing edges from RESOLVED/CLOSED.

## I. Communication tests / e2e setup

- No existing communication tests (dormant module). The established real-stack e2e pattern (`scripts/ops-0NN-e2e.mjs`): throwaway DB `salamat_e2e_ops0NN` (drop/create per run, dropped in finally), `npm run migration:run` inside the script, `node dist/src/main.js` on `PORT=3997`, admin login, permission toggle = DELETE/INSERT `auth.role_permissions` by code. Reused as-is for Phase 4.

## J. OpenAPI process

- Hand-maintained `openapi/openapi-v1.yaml` gated by `npm run openapi:check` (lint + path validation; EXIT=0 required). Panel consumes a committed snapshot copy pinned by `apiContract.test.js`. Panel changes this phase: NONE expected (no Support UI in scope; `/notifications/unread-count` already consumed) — snapshot refresh only if a panel-declared contract changes.

## K. Support role / team organization assumptions (locked inputs)

- OPS-004 Decision log (signed): **#1** ticket-centric — each ticket owns one message thread; **#2** ONE open case per (user, category) → partial unique REQUIRED; **#3** reopen from RESOLVED/CLOSED ≤ **7 days**, else new ticket; **#4** Support health data: L0/L1 with permission+audit, L2 only with explicit user/ticket-linked request + mandatory audit, **L3 forbidden**; **#6** sub-roles are PERMISSIONS, not new roles; **#8** attachments OUT of V1 → OPS-047.4 = **DEFERRED BY ARCHITECTURE DECISION**; **#11** membership = `organization_member(org,user)`; **#15** erase = anonymize (ticket/message skeleton + audit survive, PII cleared).
- `organization.organization.kind` includes `support_team`; members carry `role_in_org ∈ {agent, supervisor, admin}`.

## Reusable components (no new parallel architecture)

PermissionGuard/@Permissions + PermissionsService · OrganizationContextService · AuditService (additive EM param) · NotificationCreatorService + templates + dispatcher · NotificationDedupService · IdempotencyMiddleware + api_idempotency_keys · ThrottlerGuard · JwtAccessGuard · connection/Organization entities · prescription state-machine pattern · e2e harness.

## Incompatible patterns / anti-patterns to avoid

1. Content-style post-commit audit → OPS-042 forbids; audit joins the mutation transaction.
2. Free-form varchar status/type without CHECK → forbidden for new lifecycle columns.
3. Client-trusted `organization_id`/`assignee_id` → never; derived server-side.
4. New auth role / parallel support tables beyond the two roadmap-prescribed tables → forbidden.
5. PG enum value ADD cannot be undone with DROP VALUE → down() = type rebuild, documented.

## Risks

- R1: `sender_id NOT NULL` on chat_messages — SYSTEM messages need an author identity → use the acting agent's id with `author_role='SYSTEM'`? **Decision:** SYSTEM visibility rows are written by the server during lifecycle events with `sender_id` = the transitioning actor (documented; satisfies NOT NULL without inventing a synthetic user).
- R2: ALTER TYPE in migrations (see E) — split migrations.
- R3: fresh DB has no legacy rows — backfill is a no-op (report will state this honestly).
- R4: conversation.type controlled vocabulary — define `support_ticket` as the single locked value (Decision #1 makes every conversation a ticket thread); CHECK + default; zero legacy rows to migrate.

## Decisions that must remain unchanged

OPS-004 #1/#2/#3/#4/#6/#8/#11/#15 · OPS-011 permission-only gates · OPS-012 membership model · OPS-015 requireView chain (no bypass) · OPS-016 route-coverage guard (must stay green) · OPS-033 audit masking/export conventions · ONE idempotency mechanism · ONE audit system · ONE notification system.
