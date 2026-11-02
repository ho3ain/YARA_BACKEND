# Yara Care Circle — Backend Final Architecture
**Date:** 2026-11-02  
**Scope:** YARA_BACKEND  
**Status:** IMPLEMENTED — Foundation complete  
**Reference:** CARE-CIRCLE-COMPREHENSIVE-AUDIT-2026-11-02.md

---

## 1. Executive Summary

The Care Circle backend has been consolidated from a dual-system architecture into a single Source of Truth. All patient↔caregiver relationships now flow through the generic `Connection` entity, with `PatientCaregiver` retained as a backward-compatible legacy read path for V1.0.0-frozen clients.

Key architectural decisions:
- **Connection** is the single Source of Truth for all caregiver relationships
- **Actor/Subject** distinction is enforced at every treatment-module boundary
- **Permission model** expanded from 14 coarse permissions to 27 granular permissions with View/Log/Manage tiers
- **Mood & Symptoms** default to OFF for new caregiver relationships
- **Offline revocation** is enforced at sync time via `ConnectionSyncValidationService`
- **CareTask** is implemented as an independent entity (not tied to Reminder Occurrence)
- **Actor attribution** added to `MedicationIntakeLog` via `recorded_by_user_id`

---

## 2. Architecture Before vs After

| Aspect | Before (Dual System) | After (Single Source of Truth) |
|---|---|---|
| Relationship model | `PatientCaregiver` + `Connection` (parallel) | `Connection` only (Source of Truth) |
| Caregiver CRUD | Writes to `PatientCaregiver` | Writes to `Connection`, syncs `PatientCaregiver` for legacy |
| Relationship status | `deleted_at` soft-delete | `status` (active/revoked) + `revoked_at` + `expires_at` |
| Permission enforcement | `PatientCaregiver.permissions[]` | `Connection.permissions[]` via `PatientAccessService` |
| Relationship expiration | Not present | `expires_at` column on `connections` |
| Medication intake actor | Not tracked | `recorded_by_user_id` FK → auth.users |
| Mood/Symptoms default | No default-off | Default OFF via `DEFAULT_OFF_PERMISSIONS` |
| Offline revocation | Not enforced | `ConnectionSyncValidationService` at sync time |
| CareTask | Not implemented | Independent entity with lifecycle + audit |

---

## 3. Source of Truth: Connection Entity

**File:** `src/modules/connection/entities/connection.entity.ts`

The `Connection` entity is now the canonical model for all patient↔caregiver relationships:

| Column | Semantics |
|---|---|
| `requester_person_id` | Subject (patient who grants access) |
| `acceptor_person_id` | Actor (caregiver who receives access) |
| `acceptor_account_id` | Actor's auth account |
| `target_person_id` | Subject whose data is accessible (= requester for caregiver type) |
| `connection_type` | `'caregiver'` for Care Circle |
| `permissions` | String array of granted `CaregiverPermission` values |
| `status` | `'active'` \| `'revoked'` |
| `revoked_at` | Timestamp when revoked (null if active) |
| `expires_at` | Optional relationship expiration (null = indefinite) |
| `relationship_type` | Optional display hint (supporter, care_assistant, etc.) |
| `isActive()` | Method: checks status, revoked_at, expires_at |

**Actor/Subject rule:** `target_person_id` is always the Subject (patient). `acceptor_person_id`/`acceptor_account_id` is the Actor (caregiver).

---

## 4. Permission Model

**File:** `src/modules/userProfile/enums/caregiver-permission.enum.ts`

### Tiers

| Tier | Meaning | Example |
|---|---|---|
| VIEW | Read-only access to data | `view_medications`, `view_symptoms` |
| LOG | Contribute new entries (not manage plans) | `log_medications`, `log_mood` |
| MANAGE | Create/edit/delete plans and configurations | `manage_medication_plan`, `manage_care_tasks` |
| RECEIVE | Receive notifications | `receive_reminders`, `receive_alerts` |
| PROFILE | Profile CRUD | `view_profile`, `edit_profile` |

### Default-Off Permissions

These are NOT granted by default on new relationships — patient must explicitly grant:

- `view_mood`, `log_mood`
- `view_symptoms`, `log_symptoms`
- `view_reports`, `view_adherence`
- `receive_reminders`, `receive_followups`, `receive_alerts`

### Legacy Mapping

`EDIT_*` legacy permissions map conservatively to the new model via `LEGACY_PERMISSION_MAP`. Default-off permissions are NOT auto-granted through legacy mapping.

### Implied Permissions

`MANAGE_X` implies `LOG_X` implies `VIEW_X` (enforced in `impliedViewPermissions()`).

---

## 5. Actor/Subject Enforcement

**File:** `src/modules/userProfile/services/patientAccess.service.ts`

`PatientAccessService.resolvePatientForActor()` is the central Actor→Subject boundary:

1. No `patient_id` → resolve actor's self-patient
2. `patient_id` == actor's patient → return self (no relationship check)
3. `patient_id` != actor's patient → actor must be a caregiver with an active `Connection` + required permission
4. Doctor role → `AuthorizationPolicyService.requireView()` (health access level)
5. Any other role accessing another patient → `ForbiddenException`

Enforcement happens at:
- Controller level (Guard + `resolvePatientIdForActor`)
- Service level (repository queries scoped by resolved `patient_id`)
- Query level (no raw `patient_id` from client is trusted)

---

## 6. Offline Revocation & Sync Security

**File:** `src/modules/connection/services/connection-sync-validation.service.ts`

`ConnectionSyncValidationService.validateCaregiverAccess()` is called at sync time for every offline-queued operation:

| Check | Failure Code | Retryable |
|---|---|---|
| No relationship exists | `SUBJECT_ACCESS_DENIED` | No |
| Relationship revoked | `RELATIONSHIP_REVOKED` | No |
| Relationship expired | `RELATIONSHIP_EXPIRED` | No |
| Required permission missing | `PERMISSION_REVOKED` | No |
| Client revision predates server change | `REVISION_CONFLICT` | Yes (refresh then retry) |

Error codes are stable and machine-readable for APP mapping.

---

## 7. CareTask Architecture

**File:** `src/modules/care-task/entities/care-task.entity.ts`

CareTask is independent of Reminder Occurrence:

| Column | Semantics |
|---|---|
| `patient_id` | Subject (FK → user_profiles.patients) |
| `created_by_user_id` | Actor who created |
| `assigned_to_user_id` | Caregiver responsible |
| `title` / `description` | Task content |
| `task_type` | measurement \| medication \| activity \| symptom \| general |
| `status` | pending \| accepted \| in_progress \| completed \| cancelled \| expired |
| `priority` | low \| normal \| high \| urgent |
| `due_at` | Optional due timestamp |
| `completed_at` / `completed_by_user_id` | Completion audit |
| `related_occurrence_id` | Optional FK → reminder_occurrences (independent link) |
| `patient_confirmation_required` | Whether patient must confirm |
| `patient_confirmation_status` | none \| requested \| confirmed \| rejected |

Lifecycle transitions are validated server-side (no invalid transitions like CANCELLED → COMPLETED).

---

## 8. Audit Architecture

All Care Circle operations write to `MedicalAuditLog` via `AuditService.log()`:

| Operation | Action | Actor | Subject |
|---|---|---|---|
| Invite sent | `consent.invite_sent` (or `invite.sent`) | Patient | Patient |
| Invite accepted | `invite.accepted` | Caregiver | Patient |
| Relationship added | `caregiver.added` | Patient | Patient |
| Permissions updated | `permissions.updated` | Patient | Patient |
| Relationship revoked | `caregiver.revoked` | Patient | Patient |
| Medication intake logged | `medication.intake_logged` | Actor (from JWT) | Patient |
| Measurement recorded | `measurement.create` | Actor | Patient |
| Activity logged | `activity.log` | Actor | Patient |
| Symptom logged | `symptom.log` | Actor | Patient |
| CareTask created | `care_task.created` | Actor | Patient |
| CareTask completed | `care_task.completed` | Actor | Patient |

Audit writes use `entityManager` when part of a transaction (all-or-nothing).

---

## 9. Data Flow: Sync with Revocation

```
Client (offline)                    Backend
─────────                           ─────────
1. Log medication intake           ──► [queued locally]
2. Patient revokes caregiver       ──► Connection.status = REVOKED
3. Client comes online             ──► POST /medication/intake
                                     │
                                     ▼
                            ConnectionSyncValidationService
                                     │
                                     ├─ Relationship revoked?
                                     │     └─► 403 RELATIONSHIP_REVOKED
                                     ├─ Permission missing?
                                     │     └─► 403 PERMISSION_REVOKED
                                     ├─ All checks pass?
                                     │     └─► Accept + Audit
                                     └─ Revision conflict?
                                           └─► 409 REVISION_CONFLICT
```

---

## 10. Module Dependencies

```
AppModule
├── UserProfileModule     (Patient, Caregiver, PatientCaregiver legacy)
├── ConnectionModule      (Connection — Source of Truth)
├── AuthorizationModule   (AuthorizationPolicyService)
├── AuditModule           (MedicalAuditLog, AuditService)
├── ConsentsModule        (ConsentGrant, ConsentService)
├── MedicationModule      (MedicationIntakeLog + recorded_by_user_id)
├── MeasurementModule     (MeasurementRecord + recorded_by_user_id)
├── ActivitiesModule      (ActivityLog + recorded_by_user_id)
├── SymptomModule         (SymptomLog + recorded_by_user_id)
├── NotificationModule    (NotificationAuthorizationService)
├── CareTaskModule        (CareTask entity + service + controller)
└── ReportModule          (ReportAccessService — planned)
```

---

## 11. Backward Compatibility

- `PatientCaregiver` table is preserved (not dropped)
- Legacy V1 clients reading `PatientCaregiver` still work
- `CaregiverService.listPatientCaregivers()` merges Connection + legacy entries
- `CaregiverService.add/update/deletePatientCaregiver()` writes to Connection first, then syncs legacy
- `CaregiverPermission` enum is additive — old `EDIT_*` values still normalize via `LEGACY_PERMISSION_MAP`

---

## 12. Known Limitations

| Limitation | Mitigation |
|---|---|
| Node modules not installed in CI — TypeScript compile not verified | Manual code review performed |
| Report module exists as service only — no controller endpoints yet | `ReportAccessService` ready for controller implementation |
| Offline queue (frontend) does not yet call `ConnectionSyncValidationService` | Backend contract defined; frontend integration pending |
| Consent is per-user, not per-caregiver-relationship | Documented as future enhancement |

---

**End of Architecture Document.**