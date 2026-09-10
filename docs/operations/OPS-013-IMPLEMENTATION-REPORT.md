# OPS-013 — IMPLEMENTATION REPORT (Phase 1 · Doctor professional profile)

## 1. Exact objective
Give the `doctor` role a real identity: `user_profiles.doctors` (mirror of pharmacists incl. the license CHECK), a `doctor/profile` surface mirroring `pharmacist/profile` (GET me / PATCH me), verification stamp columns for doctors AND pharmacies, object-level authorization (self or admin-with-`users.manage`), and profile audits (roadmap OPS-013).

## 2. Baseline
git `5af8aa1` (OPS-012) clean · tsc 21 · jest 113 suites (99/14) / 767 tests (687/80) · openapi EXIT=0 (Code 231/Spec 232) · migrations 18/18 · OPS-010/011/012 e2e PASS.

## 3. Evidence inspected
`ConnectionType.DOCTOR` enabled + `@Roles('doctor')` consumed in progress/measurement/activities/medication-catalog — with NO doctor table/endpoint (the roadmap's exact gap); pharmacist profile controller/service/DTO read to mirror structurally; NO existing creation flow for pharmacist profiles (legacy data) → the doctor creation path is the PATCH-me upsert, matching the roadmap test's "create"; live schema introspection for FK/NOT NULL details.

## 4. Current implementation (after this step)
- `user_profiles.doctors`: doctor_id PK, UNIQUE(user_id) FK users, first/last name NOT NULL, `license_number` NOT NULL + `CHK_doctor_license_nonempty` (mirror of the pharmacist CHECK), picture, and the verification trio (`verification_status` indexed / `verified_at` / `verified_by`) — all NULL: the verification WORKFLOW is OPS-014's, this step only carries the columns. `pharmacies` gains `verified_at`/`verified_by` in the same migration (roadmap: both kinds simultaneously).
- `doctor/profile` (JwtAccessGuard + RolesGuard + PermissionGuard): class gate `@Roles(doctor)` + `doctor.profile.manage` (seeded to doctor by data migration); `GET me`, `PATCH me` (UPSERT — creation demands first/last + non-empty license; 400 otherwise; audits `doctor.profile.create`/`doctor.profile.update` with changed fields), and admin overrides `GET/PATCH :user_id` gated `@Roles(admin)` + `users.manage` (the roadmap object-level rule; the envelope code tells which gate denied: role → FORBIDDEN, permission → PERMISSION_DENIED).
- Verification fields are NEVER writable from this surface (unit-proven); `doctor.verify` event name reserved for OPS-014.

## 5. Gap analysis (before → after)
Doctors could not exist beyond an enum string; the "Active Doctors" KPI had no table to count. After: identity + license + lifecycle audits exist, OPS-030's KPI can count `user_profiles.doctors`, and OPS-014's queue has its columns.

## 6. Implementation notes
"Notifications: به admin هنگام درخواست تأیید" is tied to the verification-request flow — deferred to OPS-014 (no verification request state exists in this step; nothing faked). Upsert-on-PATCH is the documented creation path (no separate endpoint invented).

## 7. Files changed
NEW: `src/migrations/1790000000003-DoctorProfileFoundation.ts` · `src/entities/user-profiles/doctor.entity.ts` · `src/modules/userProfile/{controllers/doctorProfile.controller.ts, services/doctorProfile.service.ts, dto/update-doctor-profile.dto.ts}` · `services/doctorProfile.service.spec.ts` · `scripts/ops-013-e2e.mjs` · MODIFIED: `userProfile.module.ts` (entity/controller/service + AuditModule + AuthModule) · `openapi/openapi-v1.yaml` (4 paths, tag doctor-profile).

## 8. Database changes
New `user_profiles.doctors` table (UNIQUE user_id, license CHECK, 2 indexes incl. verification_status, FK user + verified_by); `pharmacies.verified_at/verified_by` (+FK); seed `doctor.profile.manage`→doctor. Non-destructive; 19/19 migrations on empty DB; down removes exactly these.

## 9. API changes
4 new operations (`/doctor/profile/me` GET/PATCH, `/doctor/profile/{user_id}` GET/PATCH) documented. openapi:check EXIT=0 (Code 233/Spec 234).

## 10. Authorization changes
Object-level: self-only via me; other doctors' profiles only through `users.manage` admin routes (e2e proves doctor-B denial + admin access); permission `doctor.profile.manage` seeded; no client-supplied identity trust (targets from token, or admin path param under permission).

## 11. Audit changes
`doctor.profile.create` (license, created_by) · `doctor.profile.update` (changed_fields, changed_by) — one row per transition; verification events reserved for OPS-014.

## 12. Tests
Unit: doctorProfile.service.spec (7 — upsert create + audit, partial creation 400, update + changed_fields audit, license-empty 400, 404, admin changed_by, verification fields never written). **7/7 pass.**

## 13. Exact gate results (after)
tsc **21** (identical) · jest **114 suites (100/14) / 774 tests (694/80)** — +1 suite, +7 passing; the 80 pre-existing failures unchanged · openapi:check **EXIT=0** · migration:run on empty DB **EXIT=0 (19/19)** · build **EXIT=0** · `scripts/ops-013-e2e.mjs` **PASS (18/18 steps)** · cross-step: OPS-010/011/012 e2e all **PASS** on this build.

## 14. Security verification
Doctor-B cannot read or mutate doctor-A's profile (403, object-level); admin path requires the permission; profile surface cannot touch verification state (no self-approval vector); license immutability-to-empty enforced before the DB CHECK.

## 15. Regression result
tsc 21=21 · failing suites 14=14 · failing tests 80=80 · openapi green · OPS-001 baseline intact · OPS-010/011/012 e2e green on this build.

## 16. Commit
`feat(ops): OPS-013 — doctor professional profile: user_profiles.doctors (license CHECK mirror, verification columns for doctors+pharmacies), doctor/profile GET/PATCH me upsert + users.manage admin routes, doctor.profile.manage seeded; 7 unit tests + 18-step real-server e2e PASS`

## 17. Remaining risks
Verification status vocabulary + approve/reject workflow = OPS-014 (columns intentionally NULL until then); admin-notification-on-verification-request deferred with it; doctor↔patient relationships remain in the connection system (never merged — locked separation).

## 18. Why the next step was started
OPS-014 (verification workflow, explicitly IN V1 per the roadmap's V1 decision list "OPS-010…016") depends on OPS-012/013 — complete and green → started per authorization.
