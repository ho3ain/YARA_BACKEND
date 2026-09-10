# OPS-006 — AUTHORIZATION MODEL & POLICY-ENGINE DIRECTION (Phase 0.5 · v1.0 · 2026-09-10)

> Roadmap step: **OPS-006 — Authorization model + policy engine direction** (covers axes 3, 5, 6, 17-contract).
> Nature: DECIDE + CONTRACT. No code. This is the reference every guard/policy implementation (OPS-011, OPS-015, OPS-016, OPS-041, OPS-045, OPS-061…) must satisfy.
> Companion report: `OPS-006-IMPLEMENTATION-REPORT.md`.

## 1. The target authorization chain (locked)

```
Role → Permission → Organization → Membership → Relationship → Resource → Context → Policy → Data → Audit
```

Every protected operation must be answerable against all ten links; the nine canonical questions (WHO / WHAT / WHICH ORGANIZATION / WHICH RESOURCE / WHAT RELATIONSHIP / WHAT CONTEXT / POLICY SATISFIED / WHICH DATA LEVEL / AUDITED) are the acceptance vocabulary for reviewing any authorization change.

## 2. Engine direction — DECIDED (evidence-based)

**RBAC + resource/relationship/context-aware policy enforcement. NOT ABAC — ABAC is not implemented and must not be claimed.**

Direction: **per-domain `AuthorizationPolicy` services with a shared decision contract**, plus shared guard primitives — not a central rule engine now.

- **Decision contract (locked):** every policy answers `{ allowed: boolean; reason: string }`; the `reason` is a stable machine code (feeds 403 envelope + audit `policy_decision`).
- **Precedent in repo today:** scattered per-service checks (`connection.service.ts` owner-only permission changes; `ProgressAccessService` subject resolution; `PharmacistContextService` ownership) — the pattern exists, the CONTRACT does not. Phase 1 unifies the contract without relocating domain knowledge: each domain keeps its own policy service; the shared shape + helpers come from OPS-011.
- **Fail-closed rule (locked):** unknown permission, unknown org, unknown relationship, expired relationship, or missing `access_reason` for a sensitive read ⇒ deny with stable 403 `code`. Never allow-by-default. The existing `roles.guard.ts` empty-config ⇒ `return true` behavior is a **defect class**; OPS-016's route-coverage arch-test makes an unguarded operational route a build failure.
- **UI visibility is never authorization** (locked): frontend/nav filtering is UX; every deny is enforced server-side and provable by a test using another role's token and another organization's token (spec acceptance rule 2).

## 3. The ten links — semantic ownership (who resolves what)

| Link | Resolved by | Source of truth |
|---|---|---|
| Role | `RolesGuard` + JWT claims | `auth.users.role` (CHECK-constrained per §4 rules) |
| Permission | Permission layer (OPS-011) | `auth.permissions` + role/membership bindings (new, Phase 1) |
| Organization | Membership resolver | `organization` + `organization_member` (OPS-012) — **never client-supplied org ids** |
| Membership | Membership resolver (active-only) | status `active`; suspended ⇒ every org-scoped query excludes the actor |
| Relationship | Domain relationship services | `connections` (+ `connection_requests` lifecycle); pharmacy-customer = prescriptions-derived (signed decision #17) |
| Resource | The route's entity resolution (404 before 403 leak rules per §15 "do not leak existence") | domain tables |
| Context | Route-level facts: `access_reason`/ticket linkage, throttle state, working state | request-scoped |
| Policy | Domain `AuthorizationPolicy.{allowed,reason}` | this contract |
| Data | Level mapping L0–L4 (spec §15) + projections (`support_customer_context` ≠ `doctor_patient_detail`) | §15 model |
| Audit | `AuditService` in-transaction + `*.view` for sensitive reads | OPS-008 audit contract |

## 4. Rules for Phase 1+ implementations (binding)

1. Every operational route declares its required permission key(s); the arch-test (OPS-016) fails the build otherwise. Keys are `domain.resource.action` strings (examples in spec §4: `support.ticket.read`, `health.patient.context.read`, `pharmacy.refill.fulfill`, `content.article.publish`, `audit.record.read`, `users.pii.read`).
2. Sub-roles are permission bundles, never new `UserRole` values (signed decision #6).
3. Organization/relationship checks NEVER collapse into the role check; a role grant without a valid membership/relationship must still deny (spec principle 4).
4. Sensitive reads: permission + relationship/org + `access_reason` + view-audit, all server-side (spec §15; admin has no automatic clinical access — signed decision #5).
5. Deny results: 403 with the canonical envelope `{code,status,message,correlation_id,path}` (spec §4 rule 4); 404-leak only where a documented non-existence-privacy rule says so.
6. Policy code contains NO business data queries beyond what the decision needs; policy ≠ domain logic.
7. Future Security Center (spec §14B) consumes audit signals — it never becomes an enforcement path.

## 5. Sync impact

- Panel: will consume `/me/permissions` (spec §6) — permission-aware nav per workspace; nothing to change in this step.
- `salamat_patientApp`: unaffected (end-user JWT flows unchanged); any future permission-scoped API change reaches mobile only through the OpenAPI contract gate. No mobile work in OPS-006.

## 6. Gate

Contract consistency with OPS-005 inventory (capabilities 2/3/6) verified; no code delta; tsc/jest/OpenAPI baselines unchanged (joint final gate at OPS-009). Known red line recorded: `roles.guard.ts` allow-by-default gap — owned by OPS-011/OPS-016, tracked, not silently accepted.
