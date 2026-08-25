"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomLegacyMappingService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const patient_symptom_entity_1 = require("../../../entities/tracking/patient-symptom.entity");
const patient_health_log_entity_1 = require("../../../entities/tracking/patient-health-log.entity");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
const symptomLog_entity_1 = require("../../../entities/symptom/symptomLog.entity");
const patient_entity_1 = require("../../../entities/user-profiles/patient.entity");
/**
 * Non-destructive backfill/mapping contract between the deprecated
 * `tracking.patient_symptoms` table and the canonical Symptom domain.
 *
 * Hard rules:
 *
 * - `patient_symptoms` row is NEVER deleted.
 * - Source ID is preserved as `legacy_source = 'patient_symptom'`
 *   and `legacy_source_id = patient_symptom.patient_symptom_id`.
 * - Mapping is performed only when `severity` falls within [0, 10].
 * - When the row already has a SymptomLog with the same `legacy_source_id`,
 *   the backfill is idempotent and returns the existing target.
 *
 * `PatientHealthLog.mood` and `PatientHealthLog.sleep_quality` are
 * NOT auto-migrated. They are reconciled with the Symptom domain
 * via canonical `mood_score` (0..10) on SymptomLog; the legacy column
 * remains deprecated but present for auditability.
 */
let SymptomLegacyMappingService = class SymptomLegacyMappingService {
    constructor(legacySymptomRepo, healthLogRepo, planRepo, logRepo, patientRepo) {
        this.legacySymptomRepo = legacySymptomRepo;
        this.healthLogRepo = healthLogRepo;
        this.planRepo = planRepo;
        this.logRepo = logRepo;
        this.patientRepo = patientRepo;
    }
    /**
     * Maps a single PatientSymptom row into a SymptomLog.
     *
     * Quarantine conditions (returned with status='quarantined'):
     *   - severity is null or outside [0, 10]
     *   - patient has no resolvable Self Patient
     *   - canonical SymptomPlan with the same provenance is not present
     */
    async mapPatientSymptom(patientSymptomId) {
        const row = await this.legacySymptomRepo.findOne({
            where: { patient_symptom_id: patientSymptomId },
        });
        if (!row) {
            throw new common_1.BadRequestException(`PatientSymptom ${patientSymptomId} not found`);
        }
        if (row.severity === null) {
            return {
                status: 'quarantined',
                reason: 'severity is null; cannot migrate without guessing baseline',
            };
        }
        if (row.severity < 0 || row.severity > 10) {
            return {
                status: 'quarantined',
                reason: `severity ${row.severity} outside canonical [0, 10]`,
            };
        }
        // Idempotency: already mapped?
        const existing = await this.logRepo.findOne({
            where: {
                legacy_source: 'patient_symptom',
                legacy_source_id: row.patient_symptom_id,
            },
        });
        if (existing) {
            return {
                status: 'ok',
                target: { symptom_log_id: existing.log_id },
            };
        }
        // Plan lookup — we map only if a Plan already references this row
        const plan = await this.planRepo.findOne({
            where: {
                legacy_source: 'patient_symptom',
                legacy_source_id: row.patient_symptom_id,
            },
        });
        if (!plan) {
            return {
                status: 'quarantined',
                reason: 'no SymptomPlan references this PatientSymptom; create the plan first',
            };
        }
        // Patient resolution — we trust row.patient_id because it has FK
        const patient = await this.patientRepo.findOne({
            where: { patient_id: row.patient_id },
        });
        if (!patient) {
            return { status: 'quarantined', reason: 'patient not found' };
        }
        const logDay = row.recorded_at.toISOString().slice(0, 10);
        const logPayload = {
            plan_id: plan.plan_id,
            patient_id: patient.patient_id,
            recorded_by_user_id: patient.user_id ?? patient.patient_id,
            logged_at: row.recorded_at,
            log_day: logDay,
            timezone: patient.timezone ?? 'UTC',
            mood_score: null,
            note: row.notes ?? null,
            legacy_source: 'patient_symptom',
            legacy_source_id: row.patient_symptom_id,
        };
        const saved = (await this.logRepo.save(this.logRepo.create(logPayload)));
        return { status: 'ok', target: { symptom_log_id: saved.log_id } };
    }
    /**
     * Reconcile the deprecated `PatientHealthLog.mood` column with the canonical
     * Symptom domain.
     *
     * Returns a summary of the reconciliation outcome (no destructive update).
     */
    async reconcileHealthLogMood(healthLogId) {
        const row = await this.healthLogRepo.findOne({
            where: { health_log_id: healthLogId },
        });
        if (!row) {
            throw new common_1.BadRequestException(`PatientHealthLog ${healthLogId} not found`);
        }
        if (row.mood === null) {
            return { status: 'ok', mood_score: null };
        }
        // Legacy `mood` is stored as a string label (e.g. "good", "bad").
        // The canonical Symptom domain uses a numeric 0..10 `mood_score`.
        // We do NOT guess a numeric value from a free-text label.
        return {
            status: 'quarantined',
            mood_score: null,
            reason: "PatientHealthLog.mood is a free-text label and cannot be deterministically mapped to numeric mood_score [0, 10]; canonical SymptomLog.mood_score must be authored explicitly",
        };
    }
};
exports.SymptomLegacyMappingService = SymptomLegacyMappingService;
exports.SymptomLegacyMappingService = SymptomLegacyMappingService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_symptom_entity_1.PatientSymptom)),
    __param(1, (0, typeorm_1.InjectRepository)(patient_health_log_entity_1.PatientHealthLog)),
    __param(2, (0, typeorm_1.InjectRepository)(symptomPlan_entity_1.SymptomPlan)),
    __param(3, (0, typeorm_1.InjectRepository)(symptomLog_entity_1.SymptomLog)),
    __param(4, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], SymptomLegacyMappingService);
