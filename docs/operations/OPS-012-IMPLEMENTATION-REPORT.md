# OPS-012 — IMPLEMENTATION REPORT (Phase 1 · Organization + membership)

## 1. Exact objective
`organization` / `organization_member` / `organization_unit` per the locked model; pharmacy and support teams become organizations; the backfill mirrors `pharmacies.owner_pharmacist_id` into an owner membership; the refill/pharmacy scope derives from MEMBERSHIP instead of the deprecated `Pharmacist.pharmacy_id` column — with cross-org isolation proven (roadmap OPS-012).

## 2. Baseline
git `99fd720` (OPS-011) clean · tsc 21 · jest 111 suites (97/14) / 748 tests (668/80) · openapi EXIT=0 (Code 227/Spec 228) · migrations 17/17 · OPS-010/011 e2e PASS.

## 3. Evidence inspected
`Pharmacy.owner_pharmacist_id` → `Pharmacist.pharmacist_id` (RESTRICT FK) — the backfill must JOIN `pharmacists.user_id` because membership speaks USER identity; `refillManagement.service.ts` scoped by the deprecated `pharmacist.pharmacy_id` (the exact gap the roadmap names); `PharmacistContextService` owner-only `getPharmacistWithPharmacy`; live schema introspection for fixture columns; `RolesGuard('pharmacist')` string-literal usage on the refill controller (OPS-016 normalization target, untouched here).

## 4. Current implementation (after this step)
- `organization.organization` (kind CHECK pharmacy|support_team|clinic, name non-empty, status, timezone, verified_at nullable) · `organization.organization_member` (UNIQUE(org,user), role_in_org CHECK over the six locked roles, status active|suspended, invited_by, joined_at, ended_at) · `organization.organization_unit` (roadmap-named branch table; deliberately minimal — no consumer yet).
- Per-kind role vocabularies (locked): pharmacy owner|pharmacist|staff; support_team agent|supervisor|admin; clinic has NO V1 vocabulary → member adds fail closed (400) rather than accept an undefined role.
- `admin/organizations` surface (`org.member.manage` permission, seeded to admin): create org (audit `organization.create`), list, list members, add member (audit `organization.member.add`; UNIQUE conflict → 409; an ended membership is RE-ACTIVATED, not forked — payload records `reactivated`), suspend/reactivate (audit `organization.member.suspend` / documented `organization.member.status_change` counterpart), remove (ended_at stamped; audit `organization.member.remove`). Owner memberships cannot be suspended/removed via status flips (409 — ownership transfer is a different operation). New member: SYSTEM in-app notification + invite mail with truthful outcome.
- `OrganizationContextService` — live membership resolution (active AND ended_at IS NULL) per request; exported for authorization paths.
- **Scoping rewrite**: `PharmacistContextService.getPharmacistWithPharmacy` resolves in ordered tiers — (1) active pharmacy-org membership (canonical), (2) `owner_pharmacist_id` (pre-OPS-012 canonical fallback), (3) deprecated `Pharmacist.pharmacy_id` (read-only compat) — deny when none. `refillManagement` (list/approve/reject/fulfill) now scopes through it; `pharmacies.organization_id` (nullable, UNIQUE, FK) links profile→org.

## 5. Gap analysis (before → after)
"Pharmacy X = A+B+C" was not expressible; refills scoped by a deprecated column; no multi-employee model; no org isolation tests. After: membership is the single authorization source for the pharmacy surface, owners are mirrored members, staff members scope identically, and suspension/removal cuts access on the next request.

## 6. Implementation notes
The backfill uses `organization.org_id = pharmacies.pharmacy_id` ONLY for mirrored rows (deterministic, idempotent, 1:1 by construction); API-created organizations mint their own ids. **Latent defect repaired within the rewritten scope**: the refill list joined the COLUMN name (`rr.patient_medication`) instead of the relation property (`patientMedication`) — `/pharmacist/refills` 500'd for every caller even before this step; documented as a repair, not silent.

## 7. Files changed
NEW: `src/migrations/1790000000002-OrganizationFoundation.ts` · `src/entities/organization/{organization,organization-member,organization-unit}.entity.ts` · `src/modules/organization/**` (module, controller, service, context service, DTOs, spec) · `src/modules/prescription/services/pharmacistContext.membership.spec.ts` · `scripts/ops-012-e2e.mjs` · MODIFIED: `pharmacy.entity.ts` (+organization_id) · `pharmacistContext.service.ts` (tiered resolution) · `refillManagement.service.ts` (membership scoping + join repair) · `prescription.module.ts`, `userProfile.module.ts` (+OrganizationModule) · `app.module.ts` · `openapi/openapi-v1.yaml` (6 paths, new tag).

## 8. Database changes
New `organization` schema with 3 tables, CHECKs, UNIQUE(org,user), 3 indexes, FK user→auth.users; `pharmacies.organization_id` nullable+UNIQUE+FK; backfill: one org per pharmacy, owner membership via `pharmacists.user_id`; seed `org.member.manage`→admin (data migration). Down removes exactly these (audit rows for org entities deleted first to satisfy FKs).

## 9. API changes
6 new admin operations (create/list organizations, list/add/status/remove members) documented with bearer security + full error semantics. openapi:check EXIT=0 (Code 231/Spec 232).

## 10. Authorization changes
Membership-derived scoping enforced server-side (org predicate in the query); cross-tenant reads 403; suspended/removed members denied immediately (no cache); owner anchor protected; role vocabularies never mixed across kinds.

## 11. Audit changes
`organization.create`, `organization.member.add` (with reactivated flag + invite_mail outcome), `organization.member.suspend` {from,to}, `organization.member.status_change` (documented reactivation counterpart), `organization.member.remove` {ended_at}. One row per mutation (e2e asserts counts).

## 12. Tests
Unit (19): organization.service.spec (13 — vocab fail-closed incl. clinic, duplicate 409, reactivation path, owner suspend/remove 409, suspend/status_change/remove audit names, 404s, create audit) + pharmacistContext.membership.spec (6 — tier1 membership, tier2 ownership, tier3 legacy, fail-closed deny, unlinked-org deny, missing profile). **19/19 pass.**

## 13. Exact gate results (after)
tsc **21** (identical) · jest **113 suites (99/14) / 767 tests (687/80)** — +2 suites, +19 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** · migration:run on empty DB **EXIT=0 (18/18)** · build **EXIT=0** · `scripts/ops-012-e2e.mjs` **PASS (22/22 steps)**: two pharmacies, staff membership via API, list contains ONLY own-pharmacy rows, cross-tenant approve → 403, suspend → 403 same token, reactivate → 200, remove → 403 (ended_at), owner suspend/remove → 409, vocabulary → 400, audit rows exact · OPS-010 + OPS-011 e2e re-run **PASS** on this build.

## 14. Security verification
Cross-org isolation proven over real HTTP (A cannot read or mutate B's rows); IDOR denied on object-level action; suspension/removal immediate via live membership resolution; no client-supplied org trust (org ids come from the actor's memberships, never from request bodies); owner anchoring prevents org lockout via status flips.

## 15. Regression result
tsc 21=21 · failing suites 14=14 · failing tests 80=80 · openapi green · OPS-001 baseline intact · OPS-002/003 gates green · OPS-010/011 e2e green on this build.

## 16. Commit
`feat(ops): OPS-012 — organization + membership foundation: organization/organization_member/organization_unit, owner backfill from pharmacies, membership-derived refill scoping (tiered fallbacks), org.member.manage surface with per-kind vocabularies; latent refill-list join repaired; 19 unit tests + 22-step real-server e2e PASS`

## 17. Remaining risks
Tier-2/3 fallbacks are documented transition paths with a retirement due in a later step (OPS-061/062); membership role CHANGE endpoint deferred (add/remove express it today; roadmap's `member.role_changed` event lands with the role-admin step); multi-pharmacy membership resolves oldest-first (no V1 consumer for multi-org pharmacists).

## 18. Why the next step was started
OPS-013 (doctor professional profile) depends on OPS-010/012/OPS-004(#13) — complete and green → started per authorization.
