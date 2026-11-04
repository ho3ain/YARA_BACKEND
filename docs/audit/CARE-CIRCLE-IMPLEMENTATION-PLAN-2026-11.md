> **یادداشت راستی‌آزمایی ۲۰۲۶-۱۱-۰۲:** این فایل برنامه تاریخی است، نه گزارش اجرای کامل. وضعیت فعلی `BACKEND FOUNDATION INCOMPLETE` است؛ برای تغییرات واقعی، آزمون‌ها و کارهای باز به [Closure Verification](CARE-CIRCLE-BACKEND-CLOSURE-VERIFICATION-2026-11.md) و [معماری فعلی](CARE-CIRCLE-BACKEND-FINAL-ARCHITECTURE-2026-11.md) رجوع کنید. PatientCaregiver projection سازگاری است که بعضی writeها آن را همگام می‌کنند، اما هیچ‌گاه مرجع authorization نیست. `ConnectionSyncValidationService` به‌تنهایی enforce اجرایی را اثبات نمی‌کند.

# Yara Care Circle — Backend Implementation Plan
**Date:** 2026-11-02  
**Scope:** YARA_BACKEND only  
**Mode:** IMPLEMENTATION (not read-only)  
**Reference:** CARE-CIRCLE-COMPREHENSIVE-AUDIT-2026-11-02.md

---

## Executive Decision

**Source of Truth:** `connection.Connection` is the single Source of Truth for ALL patient↔caregiver relationships. `PatientCaregiver` is kept as a backward-compatible legacy projection; selected relationship writes synchronize it transactionally, and it is not an authorization source.

**Rationale:** `Connection` is already designed as generic (supports caregiver, doctor, pharmacy, clinic, treatment_team), has a proper status lifecycle (active/revoked), clear Actor/Subject pattern (requester/acceptor/target), `pharmacy_id` for tenant isolation, and is already used by `AuthorizationPolicyService`.

---

## Phase 1 — Permission Model Expansion (P0 — Security)

### Files to change:
1. `src/modules/userProfile/enums/caregiver-permission.enum.ts` — Expand enum
2. `src/modules/userProfile/services/caregiver.service.ts` — Update normalization

### New permissions:
- `LOG_MEDICATIONS`, `MANAGE_MEDICATION_PLAN`
- `LOG_MEASUREMENTS`, `MANAGE_MEASUREMENT_PLAN`
- `LOG_ACTIVITIES`, `MANAGE_ACTIVITY_PLAN`
- `LOG_MOOD`, `VIEW_MOOD` (separate from symptoms)
- `LOG_SYMPTOMS`, `VIEW_SYMPTOMS`
- `VIEW_REPORTS`, `VIEW_ADHERENCE`
- `RECEIVE_REMINDERS`, `RECEIVE_FOLLOWUPS`, `RECEIVE_ALERTS`
- `MANAGE_CARE_TASKS`

### Default-off: Mood, Symptoms, Reports, Adherence, Alerts

---

## Phase 2 — Relationship Consolidation (P0 — Architecture)

### Files to change:
1. `src/modules/connection/entities/connection.entity.ts` — Add `expires_at`, `relationship_type`
2. `src/modules/connection/entities/connectionRequest.entity.ts` — Already has permissions
3. `src/modules/connection/services/connection.service.ts` — Add caregiver-specific methods
4. `src/modules/userProfile/services/caregiver.service.ts` — Migrate to Connection
5. `src/modules/userProfile/services/patientAccess.service.ts` — Migrate to Connection
6. Migration: Add `expires_at` to connections table

---

## Phase 3 — Actor/Subject Attribution (P0 — Data Integrity)

### Files to change:
1. `src/entities/medication/medication-intake-log.entity.ts` — Add `recorded_by_user_id`
2. `src/modules/medication/dto/record-intake.dto.ts` — No change (actor from JWT)
3. `src/modules/medication/services/medicationIntake.service.ts` — Set `recorded_by_user_id`
4. `src/modules/medication/controllers/medicationIntake.controller.ts` — Pass actor
5. Migration: Add `recorded_by_user_id` to medication_intake_logs

---

## Phase 4 — Treatment Authorization (P0 — Security)

### Files to change:
All treatment controllers must enforce caregiver permissions:
1. `medicationIntake.controller.ts` — Already uses PatientAccessService ✓
2. `measurementRecord.controller.ts` — Check enforcement
3. `activityLog.controller.ts` — Check enforcement
4. `symptomLog.controller.ts` — Check enforcement
5. `medicationPlan.controller.ts` — Check enforcement

---

## Phase 5 — CareTask (P1 — Core Product)

### New files:
1. `src/entities/care-task/care-task.entity.ts`
2. `src/modules/care-task/care-task.module.ts`
3. `src/modules/care-task/services/care-task.service.ts`
4. `src/modules/care-task/controllers/care-task.controller.ts`
5. `src/modules/care-task/dto/*.dto.ts`
6. Migration: Create care_tasks table

---

## Phase 6 — Offline & Sync Security (P0 — Security)

### Files to change:
1. Connection revocation → invalidate cached permissions
2. Sync-time revalidation of permissions
3. Error contract for revoked/expired relationships

---

## Phase 7 — Audit, Notification, Reports (P1)

### Files to change:
1. Audit coverage for all Care Circle operations
2. Notification authorization (stop on revoke)
3. Report permissions (`view_reports`, `view_adherence`)

---

## Phase 8 — Testing & Validation (P0)

### Test files:
- Unit tests for all new services
- Integration tests for relationship lifecycle
- HTTP E2E tests for all endpoints
- Security tests (IDOR, BOLA, BFLA)
- Concurrency tests (PostgreSQL)
- Offline replay after revoke tests

---

## DoD Gates

Each phase must pass:
- [ ] Implementation complete
- [ ] Tests written and passing
- [ ] Migration tested on test database
- [ ] No regression in existing tests
- [ ] API contract documented
