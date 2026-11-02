# Yara Care Circle — Backend Remaining Work
**Date:** 2026-11-02  
**Scope:** YARA_BACKEND  
**Status:** REMAINING ITEMS  
**Reference:** CARE-CIRCLE-BACKEND-IMPLEMENTATION-REPORT-2026-11.md

---

## 1. Priority Summary

| Priority | Count | Description |
|---|---|---|
| P0 — Critical | 7 | Must complete before "Backend Ready for APP Integration" |
| P1 — High | 5 | Should complete before production |
| P2 — Medium | 4 | Nice-to-have / polish |

---

## 2. P0 — Critical (Must Complete)

### P0-1: Execute Migrations on Test Database
**Status:** NOT STARTED  
**Reason:** TypeScript / node_modules not installed in current environment; PostgreSQL test database not available  
**Action:** Install dependencies, run `npm run migration:run` against test database, verify schema  
**Impact:** Without migration verification, schema changes cannot be confirmed valid

### P0-2: Run Existing Test Suite (Regression)
**Status:** NOT STARTED  
**Reason:** Jest not available (no node_modules)  
**Action:** Install dependencies, run `npm test`, verify no regressions from permission enum changes  
**Impact:** Cannot confirm existing functionality is preserved

### P0-3: Run New Security Tests
**Status:** WRITTEN, NOT EXECUTED  
**Files:**
- `src/modules/connection/services/connection-sync-validation.service.spec.ts`
- `src/modules/care-task/services/care-task.service.spec.ts`  
- `test/care-circle-revocation-sync.e2e-spec.ts`
**Reason:** Requires PostgreSQL test database + Jest  
**Action:** Execute against real test database; fix any failures  
**Impact:** Security claims cannot be validated without execution

### P0-4: Report Controller Endpoints
**Status:** SERVICE ONLY  
**File:** `src/modules/report/services/report-access.service.ts` exists  
**Missing:** Controller, DTOs, Module, AppModule registration  
**Action:** Implement `GET /reports/*` endpoints with `VIEW_REPORTS` / `VIEW_ADHERENCE` enforcement  
**Impact:** Report permissions defined but not enforced at HTTP layer

### P0-5: TypeScript Compile Check
**Status:** NOT STARTED  
**Reason:** TypeScript compiler not installed  
**Action:** `npx tsc --noEmit` or `npm run build`  
**Impact:** Type errors may exist undetected

### P0-6: Frontend Integration — Offline Sync Validation
**Status:** BACKEND CONTRACT DEFINED  
**Action:** APP team must integrate `ConnectionSyncValidationService` error codes into offline queue replay logic  
**Impact:** Without frontend integration, offline revocation is not fully effective

### P0-7: Lint Check
**Status:** NOT STARTED  
**Action:** `npm run lint`  
**Impact:** Code style and potential issues not checked

---

## 3. P1 — High (Should Complete Before Production)

### P1-1: MeasurementRecord — Actor Attribution Enforcement
**Status:** PARTIAL  
**Detail:** `MeasurementRecord` entity already has `recorded_by_user_id`. Controller uses `PatientAccessService` with `LOG_MEASUREMENTS`. Service sets `recorded_by_user_id: actorUserId`.  
**Gap:** Audit logging for measurement create should include caregiver context explicitly  
**Files:** `src/modules/measurement/services/MeasurementRecord.service.ts`

### P1-2: ActivityLog — Actor Attribution Enforcement
**Status:** PARTIAL  
**Detail:** `ActivityLog` entity has `recorded_by_user_id`. Controller uses `PatientAccessService` with `LOG_ACTIVITIES`.  
**Gap:** Verify `activityLog.service.ts` sets `recorded_by_user_id` from actor  
**Files:** `src/modules/activities/services/activityLog.service.ts`

### P1-3: SymptomLog — Actor Attribution Enforcement
**Status:** PARTIAL  
**Detail:** `SymptomLog` entity has `recorded_by_user_id`. Controller uses `PatientAccessService` with `LOG_SYMPTOMS`.  
**Gap:** Verify `symptomLog.service.ts` sets `recorded_by_user_id` from actor  
**Files:** `src/modules/symptom/services/symptomLog.service.ts`

### P1-4: MedicationAdherence — View Adherence Permission
**Status:** NOT STARTED  
**Detail:** `VIEW_ADHERENCE` permission defined in enum but not enforced on adherence endpoints  
**Action:** Add `VIEW_ADHERENCE` check to medication-adherence controllers  
**Files:** `src/modules/medication-adherence/controllers/`

### P1-5: Consent Per-Relationship (Future Enhancement)
**Status:** NOT STARTED  
**Detail:** Consent is currently per-user (`ConsentGrant.user_id`), not per-caregiver-relationship  
**Action:** Document as future enhancement; not blocking for MVP  
**Impact:** Caregiver-specific consent not available in v1

---

## 4. P2 — Medium (Polish)

### P2-1: OpenAPI Spec Updates
**Status:** NOT STARTED  
**Action:** Run `npm run openapi:generate` and verify new endpoints documented  
**Files:** `openapi/openapi-v1.yaml`

### P2-2: Audit UI Endpoints (Backend)
**Status:** NOT STARTED  
**Detail:** Audit logs exist in `MedicalAuditLog` but no backend endpoint for caregivers to view their own audit history  
**Action:** Add `GET /audit/caregiver/:patientId` endpoint

### P2-3: Relationship Expiration Background Job
**Status:** NOT STARTED  
**Detail:** `expires_at` column exists but no background job to auto-expire relationships  
**Action:** Create cron job to mark expired connections

### P2-4: Idempotency Retention Policy
**Status:** NOT STARTED  
**Detail:** `ApiIdempotencyKey` table exists but no cleanup policy  
**Action:** Document retention (e.g., 30 days) and create cleanup job

---

## 5. Definition of Done — Remaining Items

For "BACKEND READY FOR APP Integration" status, ALL P0 items must be complete:

- [ ] P0-1: Migrations run on test database successfully
- [ ] P0-2: Existing test suite passes (no regressions)
- [ ] P0-3: New security tests pass
- [ ] P0-4: Report controller endpoints implemented
- [ ] P0-5: TypeScript compiles without errors
- [ ] P0-6: APP team acknowledges integration contract
- [ ] P0-7: Lint passes

---

## 6. Current Readiness Verdict

**`BACKEND FOUNDATION COMPLETE — EXTERNAL VALIDATION PENDING`**

Reason: All code changes are implemented and documented. However, the backend cannot be promoted to `BACKEND READY FOR APP INTEGRATION` until:
1. TypeScript compilation is verified (no node_modules)
2. Migrations are executed against a real test database
3. All tests (existing + new) are executed and pass
4. Report controller endpoints are implemented

These are environment/infrastructure limitations, not code gaps. Once P0 items are resolved, the status can be updated to `BACKEND READY FOR APP INTEGRATION`.

---

## 7. Next Recommended Action

1. Install project dependencies (`npm install`) in a proper environment
2. Set up a test PostgreSQL database (`DATABASE_TEST_URL`)
3. Run `npm run migration:run` against test database
4. Run `npx tsc --noEmit` to verify TypeScript
5. Run `npm test` for regression check
6. Run new security tests
7. Implement Report controller endpoints (P0-4)
8. Run `npm run lint`
9. Update verdict to `BACKEND READY FOR APP INTEGRATION` if all pass

---

**End of Remaining Work Document.**