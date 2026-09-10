# OPS-007 — IMPLEMENTATION REPORT (Phase 0.5 · Organization / membership / staff lifecycle)

## Objective
Lock the organization model, membership semantics, staff lifecycle (states + audit-event names), and the relationship-vs-organization separation before Phase 1/6 implementations.

## Baseline
Commit `9951aca` (OPS-006), clean tree; baselines unchanged.

## Evidence inspected
`pharmacies.owner_pharmacist_id` + `PharmacistContextService` owner-only reality (spec §27-8/10); `connections`/`connection_requests`/`connection_audit` (relationship side REAL); signed decisions #11 (organization_member, no parallel entity) and #17 (customer = prescription-based projection).

## Decisions applied
OPS-004 #11, #17; spec §5 target model; §27-8/10 gaps mapped to OPS-012/OPS-062; the `role_in_org` vocabulary and the 10-stage lifecycle with locked audit-event names are the new contract content (direct obligations of roadmap axes 4/5/7 — not invented product policy).

## Implementation
`docs/operations/OPS-007-ORGANIZATION-STAFF-CONTRACT.md` (NEW): entity shape + compat/mirroring rule for `pharmacies`, support_team-as-organization, unit/branch scoping, resource ownership, isolation semantics (suspension ⇒ immediate loss), 10-stage lifecycle table with owner steps + locked audit event names, staff-vs-enduser lifecycle separation, relationship-vs-organization separation, sync impact.

## Files changed
Contract + this report. No source/test/migration changes.

## Gates (exact)
Consistency vs OPS-005 capability 4 + OPS-006 links 3–5: **PASS** · Signed decisions applied: **PASS (#11, #17)** · No code delta: **PASS** · Ledger updated: **DONE**.

## Security implications
Suspension/revocation semantics are fail-closed by construction (query-predicate layer); membership alone can never unlock health data (§15 chain still applies); all lifecycle transitions become auditable events with before→after payloads where applicable.

## Database / API implications
Phase-1/6 migrations implement exactly these tables/columns (no second org model allowed); no API/OpenAPI change in this step.

## Unresolved issues
None. (Org-level verification flags like `verified_at` remain optional columns owned by OPS-034 verification queue — spec §8.3.)

## Downstream impact
OPS-010/012/013/014/062/070…072 + OPS-040 (team-assignment) implement against this contract.

## Commit
`docs(ops-007): organization/membership contract + 10-stage staff lifecycle with locked audit events; relationship vs organization separation`

## Final status
**OPS-007 COMPLETE** — OPS-008 started per mandate.
