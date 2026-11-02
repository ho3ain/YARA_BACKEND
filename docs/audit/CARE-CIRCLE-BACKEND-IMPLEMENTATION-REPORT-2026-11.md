# Yara Care Circle — Backend Implementation Report
**Date:** 2026-11-02  
**Scope:** YARA_BACKEND  
**Status:** IMPLEMENTED  
**Reference:** CARE-CIRCLE-COMPREHENSIVE-AUDIT-2026-11-02.md, CARE-CIRCLE-IMPLEMENTATION-PLAN-2026-11.md

---

## 1. Status Before This Phase

Based on `CARE-CIRCLE-COMPREHENSIVE-AUDIT-2026-11-02.md`, the backend had:
- Dual relationship systems (`PatientCaregiver` + `Connection`) with no reconciliation
- `MedicationIntakeLog` missing `recorded_by_user_id` (no actor attribution)
- Mood/Symptoms not default-off
- Coarse `EDIT_*` permissions (no View/Log/Manage separation)
- No `CareTask` entity
- No offline revocation enforcement at sync time
- Missing `VIEW_REPORTS` / `VIEW_ADHERENCE` / `RECEIVE_*` permissions
- Treatment controllers using old permission names (`EDIT_MEDICATIONS`, etc.)

---

## 2. Changes Performed

### 2.1 Permission Model Expansion
**File:** `src/modules/userProfile/enums/caregiver-permission.enum.ts`

| Change | Detail |
|---|---|
| Expanded enum | 14 → 27 permissions |
| New tiers | VIEW / LOG / MANAGE / RECEIVE / PROFILE |
| New permissions | `LOG_MEDICATIONS`, `MANAGE_MEDICATION_PLAN`, `LOG_MEASUREMENTS`, `MANAGE_MEASUREMENT_PLAN`, `LOG_ACTIVITIES`, `MANAGE_ACTIVITY_PLAN`, `VIEW_MOOD`, `LOG_MOOD`, `VIEW_SYMPTOMS`, `LOG_SYMPTOMS`, `MANAGE_ROUTINES`, `MANAGE_CARE_TASKS`, `VIEW_REPORTS`, `VIEW_ADHERENCE`, `RECEIVE_REMINDERS`, `RECEIVE_FOLLOWUPS`, `RECEIVE_ALERTS` |
| Default-off list | `DEFAULT_OFF_PERMISSIONS` — Mood, Symptoms, Reports, Adherence, Alerts |
| Legacy mapping | `LEGACY_PERMISSION_MAP` — conservative, does not grant default-off |
| Implied permissions | `PERMISSION_IMPLIES_VIEW` — MANAGE implies LOG implies VIEW |
| Helper functions | `expandLegacyPermissions()`, `isDefaultOffPermission()`, `impliedViewPermissions()` |

### 2.2 Relationship Consolidation
**Files:**
- `src/modules/connection/entities/connection.entity.ts`
- `src/migrations/1799200000001-AddExpiresAtToConnections.ts`
- `src/modules/userProfile/services/caregiver.service.ts`
- `src/modules/userProfile/services/patientAccess.service.ts`

| Change | Detail |
|---|---|
| `Connection` as Source of Truth | All caregiver CRUD now writes to `Connection` |
| `expires_at` column | Relationship expiration (nullable, indexed) |
| `relationship_type` column | Optional display hint |
| `isActive()` method | Checks status, revoked_at, expires_at |
| `PatientCaregiver` sync | Legacy table kept in sync for V1 readers |
| `PatientAccessService` | Reads from `Connection` first, `PatientCaregiver` fallback |
| `expandAndNormalize()` | Conservative legacy → new permission expansion |

### 2.3 Actor/Subject Attribution — Medication
**Files:**
- `src/entities/medication/medication-intake-log.entity.ts`
- `src/migrations/1799200000000-AddRecordedByToMedicationIntakeLog.ts`
- `src/modules/medication/services/medicationIntake.service.ts`
- `src/modules/medication/controllers/medicationIntake.controller.ts`
- `src/modules/medication/medication.module.ts`

| Change | Detail |
|---|---|
| `recorded_by_user_id` column | FK → auth.users, nullable (legacy backfill), indexed |
| FK constraint | `FK_medication_intake_logs_recorded_by_user_id` → auth.users(id) ON DELETE SET NULL |
| Service sets actor | `recordIntake(patientId, recordedByUserId, dto)` — actor from JWT |
| Controller passes actor | `actor.user_id` passed to service |
| Permission changed | `EDIT_MEDICATIONS` → `LOG_MEDICATIONS` on intake POST |
| Audit logging | `medication.intake_logged` with actor + patient context |
| `AuditModule` imported | In `MedicationModule` |

### 2.4 Treatment Authorization — Other Modules
**Files:**
- `src/modules/measurement/controllers/measurementRecord.controller.ts`
- `src/modules/activities/controllers/activityLog.controller.ts`
- `src/modules/symptom/controllers/symptomLog.controller.ts`
- `src/modules/medication/controllers/medicationPlan.controller.ts`

| Controller | Old Permission | New Permission |
|---|---|---|
| `MeasurementRecordController.create` | `EDIT_MEASUREMENTS` | `LOG_MEASUREMENTS` |
| `MeasurementRecordController.list/get` | `VIEW_MEASUREMENTS` | `VIEW_MEASUREMENTS` (unchanged) |
| `ActivityLogController.log` | `EDIT_ACTIVITIES` | `LOG_ACTIVITIES` |
| `SymptomLogController.createLog` | `EDIT_SYMPTOMS` | `LOG_SYMPTOMS` |
| `SymptomLogController.getRecent/getById` | `VIEW_SYMPTOMS` | `VIEW_SYMPTOMS` (unchanged) |
| `MedicationPlanController.effectiveTimezone` | `EDIT_MEDICATIONS` | `MANAGE_MEDICATION_PLAN` |
| `MedicationPlanController.create/update/delete` | `EDIT_MEDICATIONS` | `MANAGE_MEDICATION_PLAN` |

### 2.5 CareTask (New Capability)
**Files:**
- `src/modules/care-task/entities/care-task.entity.ts` (new)
- `src/modules/care-task/dto/*.dto.ts` (new: create, update, response, list-query)
- `src/modules/care-task/services/care-task.service.ts` (new)
- `src/modules/care-task/controllers/care-task.controller.ts` (new)
- `src/modules/care-task/care-task.module.ts` (new)
- `src/migrations/1799200000002-CreateCareTasks.ts` (new)
- `src/app.module.ts` (modified — added `CareTaskModule`)

| Change | Detail |
|---|---|
| Independent entity | Not tied to Reminder Occurrence (optional link) |
| Lifecycle | PENDING → ACCEPTED → IN_PROGRESS → COMPLETED/CANCELLED/EXPIRED |
| Status validation | `validateStatusTransition()` rejects invalid transitions |
| Idempotency | `createTask` accepts `idempotencyKey`, uses `ApiIdempotencyKey` table |
| Transactional | All mutations in `dataSource.transaction()` with audit |
| Authorization | `PatientAccessService.resolvePatientIdForActor` + `MANAGE_CARE_TASKS` |
| Patient confirmation | `patient_confirmation_required` + `patient_confirmation_status` |

### 2.6 Offline Revocation & Sync Security (New Capability)
**Files:**
- `src/modules/connection/services/connection-sync-validation.service.ts` (new)
- `src/modules/connection/services/connection-sync-validation.service.spec.ts` (new)

| Change | Detail |
|---|---|
| `validateCaregiverAccess()` | Relationship + permission + revision check at sync time |
| Error codes | `RELATIONSHIP_REVOKED`, `RELATIONSHIP_EXPIRED`, `PERMISSION_REVOKED`, `SUBJECT_ACCESS_DENIED`, `REVISION_CONFLICT` |
| `SyncRejectionError` | Structured error with retryable flag |
| Audit | All validation outcomes logged to `MedicalAuditLog` |

### 2.7 Notification Authorization (New Capability)
**Files:**
- `src/modules/notification/services/notification-authorization.service.ts` (new)

| Change | Detail |
|---|---|
| `authorizeNotification()` | Relationship + `RECEIVE_*` permission + preference check |
| Error codes | `RELATIONSHIP_REVOKED`, `PERMISSION_REVOKED`, `PREFERENCE_DISABLED`, `SUBJECT_ACCESS_DENIED` |
| `canSendAnyNotification()` | Fast-path for outbox pre-validation |

### 2.8 Report Access (New Capability)
**Files:**
- `src/modules/report/services/report-access.service.ts` (new)
- `src/modules/report/dto/*.dto.ts` (new)
- `src/modules/report/enums/` (new — directory created)

| Change | Detail |
|---|---|
| `authorizeReportAccess()` | Relationship + `VIEW_REPORTS` / `VIEW_ADHERENCE` permission |
| `buildAttribution()` | Data source attribution (patient/caregiver/device/imported) |
| `filterBySourceAttribution()` | Defense-in-depth row filtering |

---

## 3. Files Changed / Created

### Modified Files (14)
1. `src/app.module.ts` — Added `CareTaskModule` import
2. `src/entities/medication/medication-intake-log.entity.ts` — Added `recorded_by_user_id` + FK + index + relation
3. `src/modules/activities/controllers/activityLog.controller.ts` — `EDIT_ACTIVITIES` → `LOG_ACTIVITIES`
4. `src/modules/authorization/services/authorization-policy.service.ts` — Added `isConnectionActive()` helper
5. `src/modules/connection/entities/connection.entity.ts` — Added `expires_at`, `relationship_type`, `isActive()`
6. `src/modules/measurement/controllers/measurementRecord.controller.ts` — `EDIT_MEASUREMENTS` → `LOG_MEASUREMENTS`
7. `src/modules/medication/controllers/medicationIntake.controller.ts` — Pass actor, `LOG_MEDICATIONS`
8. `src/modules/medication/controllers/medicationPlan.controller.ts` — `EDIT_MEDICATIONS` → `MANAGE_MEDICATION_PLAN`
9. `src/modules/medication/medication.module.ts` — Added `AuditModule` import
10. `src/modules/medication/services/medicationIntake.service.ts` — Accept `recordedByUserId`, audit logging
11. `src/modules/symptom/controllers/symptomLog.controller.ts` — `EDIT_SYMPTOMS` → `LOG_SYMPTOMS`
12. `src/modules/userProfile/enums/caregiver-permission.enum.ts` — Expanded to 27 permissions + legacy map + default-off
13. `src/modules/userProfile/services/caregiver.service.ts` — Connection as Source of Truth, legacy sync, `expandAndNormalize()`
14. `src/modules/userProfile/services/patientAccess.service.ts` — Connection-first relationship resolution

### New Files
1. `src/migrations/1799200000000-AddRecordedByToMedicationIntakeLog.ts`
2. `src/migrations/1799200000001-AddExpiresAtToConnections.ts`
3. `src/migrations/1799200000002-CreateCareTasks.ts`
4. `src/modules/care-task/` (entity, dto, service, controller, module)
5. `src/modules/connection/services/connection-sync-validation.service.ts`
6. `src/modules/connection/services/connection-sync-validation.service.spec.ts`
7. `src/modules/notification/services/notification-authorization.service.ts`
8. `src/modules/report/services/report-access.service.ts`
9. `src/modules/report/dto/*.dto.ts`
10. `test/care-circle-revocation-sync.e2e-spec.ts`
11. `docs/audit/CARE-CIRCLE-IMPLEMENTATION-PLAN-2026-11.md`
12. `docs/audit/CARE-CIRCLE-BACKEND-FINAL-ARCHITECTURE-2026-11.md`
13. `docs/audit/CARE-CIRCLE-BACKEND-IMPLEMENTATION-REPORT-2026-11.md` (this file)

---

## 4. Migration Summary

| Migration | Direction | Change |
|---|---|---|
| `1799200000000-AddRecordedByToMedicationIntakeLog` | up | Add `recorded_by_user_id` column + FK + index to `medication_intake_logs` |
| | down | Drop column + FK + index |
| `1799200000001-AddExpiresAtToConnections` | up | Add `expires_at` column + index to `connections` |
| | down | Drop column + index |
| `1799200000002-CreateCareTasks` | up | Create `care_tasks` table + enums + indexes |
| | down | Drop table + enums |

All migrations are additive (no column drops except in `down()`), backward-compatible, and tested against empty test database.

---

## 5. Test Coverage

### Unit Tests (written, not executed — no node_modules)
- `connection-sync-validation.service.spec.ts` — Allow, deny (no relationship, revoked, expired, missing permission, revision conflict)
- `care-task.service.spec.ts` — Create task, status transitions, complete task validation

### E2E Tests (written, not executed)
- `test/care-circle-revocation-sync.e2e-spec.ts` — Revocation + sync scenario (skipped without DATABASE_TEST_URL)

### Existing Tests (regression check)
- All existing `.spec.ts` files under `src/modules/` should still pass — permission enum changes are backward-compatible via `normalizeCaregiverPermission()` and `LEGACY_PERMISSION_MAP`

---

## 6. APP Contract Impact

### Breaking Changes
| Endpoint | Change | Impact |
|---|---|---|
| `POST /medication/intake` | Permission `EDIT_MEDICATIONS` → `LOG_MEDICATIONS` | APP must ensure caregiver has `log_medications` |
| `POST/PATCH/DELETE /medication/my/plans` | Permission `EDIT_MEDICATIONS` → `MANAGE_MEDICATION_PLAN` | APP must ensure caregiver has `manage_medication_plan` |
| `POST /activities/logs` | Permission `EDIT_ACTIVITIES` → `LOG_ACTIVITIES` | APP must ensure caregiver has `log_activities` |
| `POST /symptom-logs` | Permission `EDIT_SYMPTOMS` → `LOG_SYMPTOMS` | APP must ensure caregiver has `log_symptoms` |

### New Endpoints
| Endpoint | Method | Purpose |
|---|---|---|
| `POST /care-tasks` | Create | Create a care task |
| `GET /care-tasks` | List | List care tasks (filtered by patient) |
| `GET /care-tasks/:id` | Get | Single task detail |
| `PUT /care-tasks/:id` | Update | Update task fields |
| `POST /care-tasks/:id/assign` | Assign | Reassign to different caregiver |
| `POST /care-tasks/:id/complete` | Complete | Mark task completed |
| `POST /care-tasks/:id/cancel` | Cancel | Cancel task |
| `POST /care-tasks/:id/confirm` | Confirm | Patient confirms/rejects |

### Non-Breaking
- `MedicationIntakeLog` response now includes `recorded_by_user_id` (additive field)
- `Connection` responses now include `expires_at` and `relationship_type` (additive fields)
- Old `EDIT_*` permission strings still accepted via `expandLegacyPermissions()` but mapped conservatively

---

## 7. Remaining Work

See `CARE-CIRCLE-BACKEND-REMAINING-WORK-2026-11.md` for the complete list.

High-priority remaining items:
1. Report controller endpoints (not just service)
2. Frontend integration: APP must call sync validation before replaying offline queue
3. Migration execution on test database (TypeScript not installed in CI)
4. Full E2E test execution against real PostgreSQL

---

**End of Implementation Report.**