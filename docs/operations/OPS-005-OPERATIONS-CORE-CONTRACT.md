# OPS-005 — OPERATIONS CORE CONTRACT (Phase 0.5 · v1.0 · 2026-09-10)

> Roadmap step: **OPS-005 — Operations Core boundary + Workspace extension model + isolation strategy** (covers architecture-lock axes 1, 21, 22).
> Nature: DECIDE + CONTRACT. **No code, no migrations.** This document is the binding boundary that Phase 1+ implements against and that every future workspace module must obey.
> Companion report: `OPS-005-IMPLEMENTATION-REPORT.md` (evidence + gate results).

## 1. Purpose

Define — once — what the shared operational layer of the YARA Operations Platform is, what each workspace module may assume, and what it must never rebuild. Future actors (clinic, laboratory, insurer, additional professionals, partner organizations) become **new domain modules over this Core**, never new platforms.

## 2. Operations Core capability inventory (status verified against repo at `cabfe31`+)

| # | Core capability | Status | Verified location (repo evidence) | Owner step if missing |
|---|---|---|---|---|
| 1 | Identity (accounts, JWT access/refresh, rotation) | **EXISTING** | `src/modules/auth/` (`auth.service.ts:293-312` refresh rotation), `guards/jwt-access.guard.ts` | — |
| 2 | Roles (6-value enum) | **EXISTING (floor)** | `src/modules/auth/enums/user-role.enum.ts`; guard `roles.guard.ts` (empty-roles ⇒ allow — gap) | OPS-011/016 |
| 3 | Permissions | **MISSING** | no `auth.permissions` table/service (spec §27-3) | OPS-011 (Phase 1) |
| 4 | Organizations / Membership | **MISSING** (pharmacy owner-only today) | `pharmacies.owner_pharmacist_id`; `PharmacistContextService` owner check; "future column" comment = the gap | OPS-012 (Phase 1), OPS-062 (Phase 6) |
| 5 | Relationships (person↔person grants) | **EXISTING** | `src/modules/connection/` (`connection.service.ts` owner-only permission change enforced), `connection_requests`, `connection_audit` | — |
| 6 | Authorization Policies | **PARTIAL** (scattered per-service checks) | per-service checks; no shared `{allowed, reason}` contract | OPS-015; contract OPS-006 |
| 7 | Workflow Engine (pattern) | **PARTIAL** (one exemplar + violators) | `PrescriptionStateMachineService.assertTransition` (atomic `WHERE id AND status=current`); refill lacks it (§27-9) | pattern locked by OPS-008 |
| 8 | Audit (write path) | **EXISTING** | `src/modules/audit/services/audit.service.ts` → `src/entities/audit/medical-audit-log.entity.ts` (indexed) | read/view/transactional: OPS-033/042 |
| 9 | Audit (read / view-audit / before-after) | **MISSING** | 0 read endpoints; 0 `*.view` events (§27-14) | OPS-033, OPS-042, OPS-045 |
| 10 | Observability | **MISSING (target)** | only `RequestIdMiddleware` (`src/common/middleware/request-id.middleware.ts`) + limited logs; no metrics/traces stack — must never be claimed | Phase-12 (boundary: OPS-008) |
| 11 | Notifications / Delivery | **EXISTING subsystem, stub providers** | `src/modules/notification/services/` = 21 services (creator/orchestrator/dispatcher/claim/dedup/rate-limiter/reconciliation/failureHandler/…) + BullMQ optional; providers return simulated `ACCEPTED` | real transport: OPS-100 |
| 12 | Search | **MISSING (aggregator target)** | per-module searches only (`pharmacist/prescriptions/search`, …) | OPS-043 |
| 13 | Knowledge Base | **MISSING** | `FAQAccordion.tsx:12-18` hard-code (mobile); no FAQ entity | OPS-050 (decision #10: content-platform type) |
| 14 | Attachments Infrastructure | **MISSING (deliberately)** | 0 upload infra (`FileInterceptor/multer` absent); out of V1 per signed decision #8 | future step; contract §29D |
| 15 | Analytics (operational/product/business) | **PARTIAL** | content analytics real; operational glue = OPS-102 | OPS-102 |
| 16 | Feature Flags / Rollout | **MISSING (target)** | no flag infra; principles in spec §29F | later (mechanism decision signed) |
| 17 | Data Governance | **PARTIAL** | L0–L4 model (spec §15) + `accountErase.service.ts` real erase; governance not yet a platform layer | OPS-015/OPS-121 |

## 3. Boundary rules (binding)

1. **One Core, many workspaces.** Capabilities §2-1…17 are implemented ONCE, in the backend, and consumed by every workspace. No workspace module (Admin, Support, Pharmacy, Doctor, or any future actor) may create its own: authorization model, audit system, notification infrastructure, search architecture, shell, attachment system, or workflow framework.
2. **Workspace module = domain module.** A workspace ships: entities + services + policies for ITS domain, routes under its namespace, and UI routes/nav in the shared shell. It consumes Core for everything else. `NEW WORKSPACE = NEW DOMAIN MODULE — NOT NEW PLATFORM`.
3. **Workspace addition checklist (must remain satisfiable without Core changes):** register module → declare permission keys → attach workspace route-guard → consume Core auth/audit/notifications/search/analytics → add workspace nav (permission-aware) → add isolation tests. If adding a workspace ever requires editing Core internals, that is an architecture defect to raise, not a pattern to follow.
4. **The mobile app (`salamat_patientApp`) is a consumer of canonical domain APIs** — never a Core peer. It stays in sync via the OpenAPI contract (OPS-003 gate) only; no Core capability is duplicated client-side.
5. **Backend is the security boundary** for every Core capability (spec principle 2). UI/nav checks are UX only.

## 4. Multi-tenant isolation strategy (locked)

Three independent layers; a resource is reachable only when ALL pass — enforced server-side:

1. **Organization scope in the query itself** — every workspace-domain query that touches org-owned resources carries the actor's resolved `organization_id`/membership predicate in SQL (never a post-query UI filter).
2. **Relationship predicate** — person↔person access (doctor/patient, caregiver) goes through `connections`-derived predicates (`connection.service.ts` is the exemplar: owner-only permission changes, active-only reads).
3. **Policy decision** — the per-domain `AuthorizationPolicy` returns `{allowed, reason}` BEFORE the query/mutation (contract: OPS-006); sensitive reads additionally require `access_reason` (spec §15) and write a view-audit record.

**Test requirement:** every new resource type ships an isolation test pair — "same role, other organization ⇒ denied" and "valid relationship, revoked ⇒ denied" — enforced repo-wide by OPS-016 (route-coverage guard) and OPS-111 (IDOR/escalation matrix). No client-supplied organization/tenant id is ever trusted; it is resolved from the authenticated actor + membership.

## 5. Sync impact (platform rule: panel + backend own this; patient app must stay consistent)

- Backend/panel: this contract is the reference for Phase 1+ implementation and panel shell permissions (`/me/permissions`).
- `salamat_patientApp`: **no changes required or made by OPS-005.** Mobile consumes domain APIs; future permission-scoped changes reach mobile only through documented OpenAPI contract changes (OPS-003 gate keeps the app's endpoints truthful). The delivery-state vocabulary (OPS-008) and KB source (decision #10) are the two places mobile will sync later, at their owning steps.

## 6. Gate

Evidence table §2 re-verified by grep at implementation time (paths recorded in the companion report). No code delta ⇒ tsc/jest/OpenAPI baselines unchanged by this step (final cross-gate at OPS-009).
