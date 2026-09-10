# OPS-009 — ARCHITECTURE LOCK (Phase 0.5 FINAL · v1.0 · 2026-09-10)
### The enterprise lock document. After this step, Phase 1/6+ builds AGAINST these contracts, not around them.

> Roadmap step: **OPS-009**. Companion release-gate evidence: `OPS-009-RELEASE-GATE-REPORT.md`.

---

## A. The final chain (locked)

```
Role → Permission → Organization → Membership → Relationship → Resource → Context → Policy → Data → Audit
```

| Link | Locked by |
|---|---|
| Role ⇢ Permission | OPS-006 (`domain.resource.action`, no enum-for-roles, signed #6) |
| Organization ⇢ Membership | OPS-007 (`organization_member`, UNIQUE(org,user), role_in_org vocab) |
| Relationship ⇢ Resource | spec §15 + OPS-007 §7 (connection-scoped ≠ org-scoped, never merged) |
| Policy ⇢ Data | OPS-006 policy contract (`{allowed, reason}`; fail-closed) |
| Everything ⇢ Audit | OPS-008 §B (13-field record; view-audit; transactional) |
| Cross-cutting workflow/delivery/truth vocabulary | OPS-008 §A/§D (atomic transitions; truthful delivery states) |
| Core vs workspace | OPS-005 (Core extends by addition; workspaces are domain modules) |

## B. Phase-1/6 module map (named, with locked risk owners)

| # | Module | Risk | Locked mitigation |
|---|---|---|---|
| 1 | Permission + Role admin (panel) | BIGGEST — real CRUD over `roles/permissions/role_permissions`, role editor, no fake placeholder | Guard contract (OPS-006) + arch-test route coverage; `roles.guard.ts` empty-config defect owned by OPS-011/OPS-016 |
| 2 | Organization + members admin | dual-write drift, orphaned ownerless pharmacies | OPS-012 backfill; membership = single authz source; suspension ⇒ immediate predicate loss |
| 3 | Support Ticket + workflows (axes 1/3) | under-modeled states/SLA/reopen | OPS-008 §A pattern; signed #1/#3/#7 (no timers); OPS-040/042/045 own |
| 4 | Audit Center (read) | exposing sensitive rows wrongly, fake records | OPS-008 §B truth rules; read-permission gated; no enrichment beyond stored fields |
| 5 | Health-data access control + audit linkage | THE clinical-safety risk | §15 chain + mandatory access_reason + view-audit; support L0/L1, L2 explicit-only, L3 forbidden (signed #4) |
| 6 | Staff lifecycle screens | orphan accounts/permissions | OPS-007 lifecycle + locked audit events; provisioning never via public self-registration |
| 7 | Refill workflow hardening | race on transition | OPS-008 §A atomic pattern (spec §27-9 defect, OPS-060) |
| 8 | Notification truth (panel + delivery) | lying UI, unsupported states | OPS-008 §D vocabulary + §E mobile sync obligation |
| 9 | Cross-workspace UX consistency | Core drift per workspace | OPS-005 workspace-addition checklist (no Core edits) |
| 10 | Search/KB/Attachments | scope creep | out-of-V1 anchors + contract-only attachments (§29D) |
| 11 | Observability | pretending V1 has it | OPS-008 §C target-only; signed #19 |
| 12 | Feature flags | inventing semantics | signed #20: mechanism later, server-side enforcement principle now |

## C. Mismatch risks (locked clarifications)

1. **Roles ⇄ Permissions ⇄ Organizations:** mismatch = assuming a role implies org-wide power. Locked: permission grants capability; membership grants scope; neither implies the other; clinical data never via org membership (§15 chain always).
2. **Ownership vs membership:** `pharmacies.owner_pharmacist_id` remains the sole ownership truth until the OPS-012 backfill; from OPS-012 onward, owner-membership is the only authz source and the direct `pharmacy_id` path (§27-10) is retired.
3. **Suspended staff:** mismatch = "suspended = read-only". Locked: suspension ⇒ zero organization access, immediately (query-predicate layer, fail-closed), plus `member.suspended` audit event.
4. **Tickets vs conversations:** mismatch = panel inventing a free chat. Locked: ticket-first (signed #1) — every message belongs to a ticket; no standalone conversation model.

## D. Forbidden without explicit product re-approval

- Inventing: subscription limits · permission scopes · org rules · relationship types · healthcare access rules · notification guarantees · SLA · retention · attachment/billing/commerce/professional-workflow policy.
- Treating audit as observability; logs as audit; membership as patient access; role as health-data access.
- Client-supplied org ids, frontend-only authorization, wildcard/temporary permissions, auth bypass, any success on unauthorized path (fail-closed everywhere).
- Faked delivery states, fake audit records, no-op logs as audit, speculative tables, fake seeds.

## E. Release-gate self-check (Phase-1 readiness)

| Gate | Result |
|---|---|
| Cross-step consistency (OPS-004 decisions reflected in OPS-005→008 contracts; no contradictions) | **PASS** (joint verification in gate report §E) |
| tsc / jest / openapi:check / lint re-run | **see gate report §C — exact numbers** |
| Migration integrity untouched (DBMIG-002; empty-DB reproducibility) | **PASS — no schema delta in Phase 0.5** |
| No hidden assumptions / invented semantics | **PASS — §D list; severity honesty preserved** |
| Roadmap ledger + §C decision log updated (×6) | **PASS — 6 DONE rows + 22/22 decisions** |

## F. What Phase 1/6 plans look like against this lock

Every implementation plan must now cite: the contract(s) it implements, the permission keys it introduces, the audit events it emits, its isolation test pair (OPS-005), its workflow transition table (OPS-008 §A), and its delivery truthfulness (§D). Steps that cannot cite these are not ready to start.
