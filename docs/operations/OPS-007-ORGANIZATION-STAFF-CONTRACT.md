# OPS-007 — ORGANIZATION / MEMBERSHIP / STAFF-LIFECYCLE CONTRACT (Phase 0.5 · v1.0 · 2026-09-10)

> Roadmap step: **OPS-007 — Organization / membership contract + staff lifecycle + relationship-scoped access** (covers axes 4, 5, 7).
> Nature: DECIDE + CONTRACT. No code, no migrations. Phase 1 (OPS-012) and Phase 6 (OPS-062) implement against this.
> Companion report: `OPS-007-IMPLEMENTATION-REPORT.md`.

## 1. Organization model (locked, compatible with today's pharmacy reality)

```
organization            (id, kind: pharmacy|support_team|clinic|…, name, status, timezone, verified_at?)
  └─ organization_member (organization_id, user_id, role_in_org, status: active|suspended,
                          invited_by?, joined_at, ended_at?)      ← UNIQUE(organization_id, user_id)
       └─ organization_unit (branch) — optional scope column on membership (unit_id?)
```

- **Role-in-org vocabulary (V1):** `owner · pharmacist · staff · agent · supervisor` (pharmacy kinds) and `agent · supervisor · admin` (support_team kinds). Additional kinds extend the enum, never reuse unrelated meanings.
- **Compatibility rule (no second model):** `pharmacies` remains the professional/registry profile; its `owner_pharmacist_id` is mirrored as `role_in_org='owner'` membership at migration time (OPS-012 backfill), after which **membership is the only authorization source** and the deprecated `Pharmacist.pharmacy_id` scoping path (spec §27-10) is retired.
- **Support teams ARE organizations** (`kind=support_team`) — assignment/queue scoping (OPS-040+) reads membership like every other workspace.
- **Organization Unit/Branch** is a scoping refinement (multi-branch pharmacies), optional per membership; absence = whole-organization scope.
- **Resource ownership:** every org-scoped resource (ticket, refill, future attachment, campaign…) carries its owning `organization_id`; queries filter by it (OPS-005 isolation layer 1).
- **Signed-decision bindings:** pharmacy customer = ≥1 prescription at the pharmacy (#17) — a *derived projection* (OPS-061), NOT membership; membership vs branch-column question closed (#11 → this model).

## 2. Isolation semantics (links to OPS-005 layer 1)

- Member of org A can never read/write org B resources — enforced by the query predicate + policy decision, proven by the mandatory test pair ("same role, other organization ⇒ denied").
- `suspended` membership ⇒ actor loses ALL org-scoped access immediately (no cached org claims in tokens beyond short-lived JWT lifetimes).
- Cross-actor rule: staff access to END-USER health data never derives from membership alone — it additionally follows §15 L0–L4 + relationship rules (membership ≠ health access).

## 3. Staff lifecycle (locked)

```
Invite → Verify → Provision → Join Organization → Assign Org Role → Assign Permissions → Active
       → Suspend → Revoke → Offboard
```

| Stage | Meaning | Owner step | Audit events (names locked) |
|---|---|---|---|
| Invite | staff account invitation issued (email/phone), pre-account or to existing account | OPS-010 | `staff.invited` |
| Verify | professional credential check (license for pharmacist/doctor) where applicable | OPS-013/OPS-014 | `staff.verified` / `staff.verification_rejected` |
| Provision | account created/enabled with role (never via public self-registration) | OPS-010 | `staff.provisioned`, `account.role_changed` |
| Join Organization | membership row created (status active) | OPS-012/OPS-062 | `member.joined` |
| Assign Org Role | `role_in_org` set/changed | OPS-062 | `member.role_changed` (before→after) |
| Assign Permissions | permission bundle linked (OPS-011 layer) | OPS-011/OPS-062 | `permission.changed` (before→after) |
| Active | working state | — | — |
| Suspend | temporary block, reversible | OPS-062/OPS-010 | `member.suspended` (+reason) |
| Revoke | membership ended; org access dies on next policy check | OPS-062 | `member.revoked` |
| Offboard | account disabled/removed from all orgs; access + tokens cut; audit retained per retention policy | OPS-010/OPS-121 | `staff.offboarded` |

**Separation rule:** staff lifecycle ≠ end-user lifecycle (phone/OTP self-service). Staff accounts are provisioned only through this lifecycle; `auth.users.role` never changes outside `staff.provisioned`/`account.role_changed` audit events. Every stage transition is audit-first (OPS-008 contract), and lifecycle events are the primary input of the future Security Center review (spec §14B).

## 4. Relationship-scoped vs organization-scoped (never merged)

- **Relationship-scoped** (person↔person, consent/permission-bearing): caregiver, doctor↔patient — via `connections` + `connection_permissions` (owner-only changes; `connection_audit` already real).
- **Organization-scoped** (staff acting for an org): pharmacy staff on pharmacy customers (customers = prescription-derived, #17), support agents on tickets via team membership.
- A single actor may hold both kinds; every authorization decision names which kind it used (OPS-006 chain link 5).

## 5. Sync impact

- Backend/panel: OPS-012 creates the tables exactly in this shape; OPS-062 builds membership UX (invite/suspend/revoke) on the locked event names; panel staff screens consume them.
- `salamat_patientApp`: **no change in this step.** Mobile-visible touchpoints arrive with their owning steps (connection flows already exist; ticket/reopen UX at OPS-063; nothing here alters mobile contracts — OpenAPI gate continues to guarantee it).

## 6. Gate

Model consistency vs OPS-005 (capability 4) and OPS-006 (links 3–5) verified; signed decisions #11/#17 applied; no code delta; joint final gate at OPS-009.
