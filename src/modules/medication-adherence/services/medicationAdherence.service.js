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
exports.MedicationAdherenceSyncService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_adherence_entity_1 = require("../../../entities/medication/medication-adherence.entity");
const medication_adherence_contract_1 = require("../contracts/medication-adherence.contract");
let MedicationAdherenceSyncService = class MedicationAdherenceSyncService {
    constructor(adherenceRepo) {
        this.adherenceRepo = adherenceRepo;
    }
    /** Rebuild/update projection from the authoritative operational Intake Log. */
    async syncFromIntake(intake) {
        const existing = await this.adherenceRepo.findOne({
            where: {
                patient_medication_id: intake.patient_medication_id,
                expected_at: intake.expected_at,
            },
        });
        const medicationPlanId = intake.medication_plan_id ?? existing?.medication_plan_id ?? null;
        if (!medicationPlanId) {
            return { synced: false, reason: 'MEDICATION_PLAN_ID_REQUIRED' };
        }
        const status = (0, medication_adherence_contract_1.projectIntakeStatus)({
            patientMedicationId: intake.patient_medication_id,
            medicationPlanId,
            expectedAt: intake.expected_at,
            intakeStatus: intake.status,
            takenAt: intake.taken_at,
        });
        await this.adherenceRepo
            .createQueryBuilder()
            .insert()
            .into(medication_adherence_entity_1.MedicationAdherence)
            .values({
            patient_medication_id: intake.patient_medication_id,
            medication_plan_id: medicationPlanId,
            expected_at: intake.expected_at,
            taken_at: intake.taken_at,
            status,
        })
            .orUpdate(['medication_plan_id', 'taken_at', 'status'], ['patient_medication_id', 'expected_at'])
            .execute();
        return { synced: true, status, medication_plan_id: medicationPlanId };
    }
    /**
     * @deprecated Projection-only compatibility method. New operational flows
     * must persist MedicationIntakeLog and call `syncFromIntake`.
     */
    async syncTakenDose(params) {
        const occurrence = await this.adherenceRepo.findOne({
            where: {
                patient_medication_id: params.patientMedicationId,
                ...(params.medicationPlanId
                    ? { medication_plan_id: params.medicationPlanId }
                    : {}),
            },
            order: { expected_at: 'DESC' },
        });
        if (!occurrence) {
            return { synced: false, reason: 'NO_MATCHING_OCCURRENCE_FOUND' };
        }
        occurrence.taken_at = params.takenAt;
        occurrence.status = (0, medication_adherence_contract_1.classifyTakenAdherence)(occurrence.expected_at, params.takenAt);
        await this.adherenceRepo.save(occurrence);
        return {
            synced: true,
            medication_plan_id: occurrence.medication_plan_id,
            expected_at: occurrence.expected_at,
            taken_at: occurrence.taken_at,
            status: occurrence.status,
        };
    }
};
exports.MedicationAdherenceSyncService = MedicationAdherenceSyncService;
exports.MedicationAdherenceSyncService = MedicationAdherenceSyncService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_adherence_entity_1.MedicationAdherence)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MedicationAdherenceSyncService);
