# Yara Care Circle — Backend → APP Integration Contract
**Date:** 2026-11-02  
**Scope:** YARA_BACKEND → YARA_APP  
**Status:** CONTRACT DEFINED  
**Reference:** CARE-CIRCLE-BACKEND-IMPLEMENTATION-REPORT-2026-11.md

---

## 1. Purpose

This document defines the stable API contract between YARA_BACKEND and YARA_APP for the Care Circle capability. The APP team should implement client-side changes to match this contract.

**No Breaking Changes to existing endpoints** — all changes are additive or permission-name changes documented below.

---

## 2. Authentication & Actor/Subject Semantics

### Authentication
- All Care Circle endpoints require a valid JWT (`Authorization: Bearer <token>`)
- `JwtAccessGuard` validates the token
- `RolesGuard` enforces role-based access (`patient`, `caregiver`, `doctor`, `admin`, `pharmacist`)

### Actor
- Extracted from JWT: `actor.user_id`, `actor.role`
- Client **cannot** spoof the actor — server extracts from validated token

### Subject
- Resolved via `PatientAccessService.resolvePatientIdForActor(actor, patientId?, permission)`
- If `patientId` omitted → actor's self-patient
- If `patientId` provided and different → actor must be a caregiver with active relationship + required permission

---

## 3. Permission Changes (APP Impact)

### Changed Permissions (Breaking for caregivers)

| Endpoint | Method | Old Permission | New Permission | APP Action |
|---|---|---|---|---|
| `/medication/intake` | POST | `EDIT_MEDICATIONS` | `LOG_MEDICATIONS` | Ensure caregiver has `log_medications` |
| `/medication/my/plans` | POST/PATCH/DELETE | `EDIT_MEDICATIONS` | `MANAGE_MEDICATION_PLAN` | Ensure caregiver has `manage_medication_plan` |
| `/activities/logs` | POST | `EDIT_ACTIVITIES` | `LOG_ACTIVITIES` | Ensure caregiver has `log_activities` |
| `/symptom-logs` | POST | `EDIT_SYMPTOMS` | `LOG_SYMPTOMS` | Ensure caregiver has `log_symptoms` |

### Unchanged Permissions
| Endpoint | Method | Permission |
|---|---|---|
| `/medication/intake-logs/:id` | GET | `VIEW_MEDICATIONS` |
| `/medication/my/plans` | GET | `VIEW_MEDICATIONS` |
| `/measurement/records` | GET/POST | `VIEW_MEASUREMENTS` / `LOG_MEASUREMENTS` |
| `/symptom-logs` | GET | `VIEW_SYMPTOMS` |

### New Permissions (Additive)
`VIEW_REPORTS`, `VIEW_ADHERENCE`, `RECEIVE_REMINDERS`, `RECEIVE_FOLLOWUPS`, `RECEIVE_ALERTS`, `MANAGE_CARE_TASKS`, `VIEW_MOOD`, `LOG_MOOD`, `MANAGE_ROUTINES`

These are **default-off** — APP must not assume they are granted. Patient must explicitly grant them.

---

## 4. New Endpoints: Care Tasks

All under `/care-tasks` with `JwtAccessGuard` + `RolesGuard`:

| Method | Path | Roles | Description |
|---|---|---|---|
| POST | `/care-tasks` | patient, caregiver, doctor, admin | Create task |
| GET | `/care-tasks` | patient, caregiver, doctor, admin | List tasks (requires `patient_id` query for non-admin) |
| GET | `/care-tasks/:id` | patient, caregiver, doctor, admin | Task detail |
| PUT | `/care-tasks/:id` | patient, caregiver, doctor, admin | Update task |
| POST | `/care-tasks/:id/assign` | patient, caregiver, doctor, admin | Reassign caregiver |
| POST | `/care-tasks/:id/complete` | patient, caregiver, doctor, admin | Mark completed |
| POST | `/care-tasks/:id/cancel` | patient, caregiver, doctor, admin | Cancel task |
| POST | `/care-tasks/:id/confirm` | patient, caregiver, doctor, admin | Patient confirm/reject |

### Create Task Request Body
```json
{
  "patient_id": "uuid",
  "title": "Measure blood pressure",
  "task_type": "measurement",
  "priority": "high",
  "description": "Check systolic and diastolic",
  "due_at": "2026-11-03T08:00:00Z",
  "patient_confirmation_required": false,
  "related_occurrence_id": "uuid",
  "idempotencyKey": "optional-client-generated-key"
}
```

### Create Task Response
```json
{
  "id": "uuid",
  "patient_id": "uuid",
  "created_by_user_id": "uuid",
  "assigned_to_user_id": "uuid",
  "task_type": "measurement",
  "status": "pending",
  "priority": "high",
  "title": "Measure blood pressure",
  "description": "...",
  "due_at": "2026-11-03T08:00:00Z",
  "completed_at": null,
  "completed_by_user_id": null,
  "patient_confirmation_required": false,
  "patient_confirmation_status": "none",
  "created_at": "2026-11-02T10:00:00Z",
  "updated_at": "2026-11-02T10:00:00Z"
}
```

---

## 5. Medication Intake — Actor Attribution

### Request (unchanged fields)
```json
POST /medication/intake
{
  "patient_medication_id": "uuid",
  "medication_plan_id": "uuid",
  "scheduled_time": "2026-11-02T08:00:00Z",
  "taken_at": "2026-11-02T08:15:00Z",
  "expected_at": "2026-11-02T08:00:00Z",
  "status": "taken",
  "dose_taken": 1,
  "note": "With breakfast"
}
```

### Response (additive field)
```json
{
  "log_id": "uuid",
  "patient_medication_id": "uuid",
  "medication_plan_id": "uuid",
  "recorded_by_user_id": "uuid",   // NEW: who recorded this
  "taken_at": "...",
  "expected_at": "...",
  "scheduled_time": "...",
  "status": "taken",
  "dose_taken": 1,
  "note": "...",
  "created_at": "...",
  "adherence_status": "..."
}
```

**APP must not assume `recorded_by_user_id` is the patient.** It may be a caregiver. Display accordingly.

---

## 6. Offline Sync — Revocation Handling

When the APP replays offline-queued operations after coming back online, the backend re-validates every operation. If the relationship was revoked while offline, the operation is rejected.

### Error Contract (sync rejection)

```json
{
  "code": "FORBIDDEN",
  "status": 403,
  "message": "The caregiver relationship has been revoked.",
  "correlation_id": "uuid",
  "path": "/medication/intake",
  "timestamp": "2026-11-02T10:00:00Z",
  "details": {
    "error_code": "RELATIONSHIP_REVOKED",
    "retryable": false,
    "revision_at": "2026-11-02T09:00:00Z"
  }
}
```

### Stable Error Codes

| Code | Meaning | Retryable | APP Action |
|---|---|---|---|
| `RELATIONSHIP_REVOKED` | Caregiver access revoked | No | Show "Access revoked" UI, stop retrying |
| `RELATIONSHIP_EXPIRED` | Relationship expired | No | Show "Relationship expired" UI |
| `PERMISSION_REVOKED` | Specific permission removed | No | Show "Permission changed" UI |
| `CONSENT_WITHDRAWN` | Patient withdrew consent | No | Show consent re-ask UI |
| `SUBJECT_ACCESS_DENIED` | No relationship / no access | No | Show "No access" UI |
| `REVISION_CONFLICT` | Relationship changed since last sync | Yes | Refresh relationship state, then retry |

**APP must not retry non-retryable errors indefinitely.**

---

## 7. Connection Object (Additive Fields)

Existing `Connection` responses now include:

```json
{
  "id": "uuid",
  "requester_person_id": "uuid",
  "acceptor_person_id": "uuid",
  "target_person_id": "uuid",
  "connection_type": "caregiver",
  "permissions": ["view_medications", "log_medications"],
  "status": "active",
  "revoked_at": null,
  "expires_at": null,                    // NEW
  "relationship_type": "supporter",      // NEW
  "created_at": "...",
  "updated_at": "..."
}
```

---

## 8. MedicationIntakeLog (Additive Field)

Existing intake log responses now include:

```json
{
  "log_id": "uuid",
  ...
  "recorded_by_user_id": "uuid | null",  // NEW
  ...
}
```

`null` means legacy record (actor unknown before this change).

---

## 9. Non-Breaking Changes Summary

| Change | Type | APP Impact |
|---|---|---|
| `recorded_by_user_id` on intake logs | Additive | Display actor info if present |
| `expires_at` on connections | Additive | Show expiry if present |
| `relationship_type` on connections | Additive | Display hint if present |
| New `/care-tasks/*` endpoints | Additive | New feature — optional adoption |
| Permission name changes (`EDIT_*` → `LOG_*` / `MANAGE_*`) | Breaking | APP must update permission checks |
| Default-off for Mood/Symptoms/Reports/Alerts | Behavioral | APP must not assume these are granted |

---

## 10. Integration Checklist for APP Team

- [ ] Update permission checks: `edit_medications` → `log_medications` for intake logging
- [ ] Update permission checks: `edit_medications` → `manage_medication_plan` for plan CRUD
- [ ] Update permission checks: `edit_activities` → `log_activities`
- [ ] Update permission checks: `edit_symptoms` → `log_symptoms`
- [ ] Handle `recorded_by_user_id` in medication intake UI (distinguish self vs caregiver)
- [ ] Handle sync errors: `RELATIONSHIP_REVOKED`, `RELATIONSHIP_EXPIRED`, `PERMISSION_REVOKED`, `REVISION_CONFLICT`
- [ ] Do not retry non-retryable sync errors
- [ ] Implement Care Task UI (optional — new endpoints available)
- [ ] Handle default-off: Mood, Symptoms, Reports, Adherence, Alerts not visible until explicitly granted
- [ ] Test offline → revoke → sync flow end-to-end

---

## 11. Support

Backend team contact: via repository issues on `ho3ain/YARA_BACKEND`

---

**End of Integration Contract.**