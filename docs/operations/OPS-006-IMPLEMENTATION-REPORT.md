# OPS-006 — IMPLEMENTATION REPORT (Phase 0.5 · Authorization model)

## Objective
Lock the authorization chain, the nine canonical questions, the engine direction (RBAC + resource/relationship/context-aware policies — no ABAC claim), and the fail-closed rules before Phase 1.

## Baseline
Commit `3642776` (OPS-005), clean tree; baselines unchanged (tsc 21 · jest 637/80/717 · OpenAPI exit 0).

## Evidence inspected
`roles.guard.ts` (empty-config ⇒ allow — the defect class OPS-016 will make unbuildable); `connection.service.ts` owner-only permission mutation (relationship-policy exemplar); `ProgressAccessService` / `PharmacistContextService` (per-domain resolution exemplars); spec §4/§15; signed decisions #5/#6.

## Decisions applied
All from the signed OPS-004 ledger + spec §4; the only new lock here is the **decision-contract `{allowed, reason}`** and the **per-domain-policy + shared-primitives direction** — both directly evidenced by the repo's existing per-service check pattern (no central engine is invented now).

## Implementation
`docs/operations/OPS-006-AUTHORIZATION-MODEL.md` (NEW): chain, question vocabulary, engine direction, link-ownership table, 7 binding rules for Phase 1+, sync impact.

## Files changed
Contract + this report. No source/test/migration changes.

## Gates (exact)
Contract consistency vs OPS-005 (capabilities 2/3/6 aligned): **PASS** · No code delta: **PASS** · Ledger updated: **DONE**.

## Security implications
Fail-closed is now contractual; the `roles.guard` gap is explicitly tracked (OPS-011/OPS-016) — this step must not and does not weaken or patch it.

## Database / API implications
None (contract-only). Permission tables arrive with OPS-011 per this contract's shape.

## Unresolved issues
None.

## Downstream impact
OPS-011/015/016/041/045/061 implement against this; OPS-111 tests prove it per route.

## Commit
`docs(ops-006): authorization model locked — 10-link chain, {allowed,reason} decision contract, per-domain policy direction, fail-closed rules`

## Final status
**OPS-006 COMPLETE** — OPS-007 started per mandate.
