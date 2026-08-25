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
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationOccurrenceReconciliationService = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_adherence_entity_1 = require("../../../entities/medication/medication-adherence.entity");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const medication_plan_entity_1 = require("../../../entities/medication/medication-plan.entity");
const medication_adherence_contract_1 = require("../contracts/medication-adherence.contract");
const adherence_status_enum_1 = require("../enums/adherence-status.enum");
const medicationOccurrence_util_1 = require("../utils/medicationOccurrence.util");
const MISSED_AFTER_MINUTES = 60;
const finalizedStatuses = new Set([
    adherence_status_enum_1.AdherenceStatus.TAKEN,
    adherence_status_enum_1.AdherenceStatus.LATE,
    adherence_status_enum_1.AdherenceStatus.MISSED,
    adherence_status_enum_1.AdherenceStatus.SKIPPED,
]);
function occurrenceKey(patientMedicationId, expectedAt) {
    return `${patientMedicationId}:${expectedAt.toISOString()}`;
}
let MedicationOccurrenceReconciliationService = class MedicationOccurrenceReconciliationService {
    constructor(planRepo, intakeRepo, adherenceRepo, eventEmitter) {
        this.planRepo = planRepo;
        this.intakeRepo = intakeRepo;
        this.adherenceRepo = adherenceRepo;
        this.eventEmitter = eventEmitter;
    }
    async reconcileRange(from, to, now = new Date()) {
        const plans = await this.planRepo.find({
            relations: ['patient_medication', 'patient_medication.patient'],
        });
        return this.reconcilePlans(plans, from, to, now);
    }
    /** Rebuild all due occurrences from persistent plans after any downtime. */
    async reconcileAllDue(now = new Date()) {
        const plans = await this.planRepo.find({
            relations: ['patient_medication', 'patient_medication.patient'],
        });
        const activePlans = plans.filter((plan) => plan.patient_medication?.is_active !== false);
        if (!activePlans.length)
            return { plans: 0, occurrences: 0 };
        const earliestStart = new Date(Math.min(...activePlans.map((plan) => new Date(plan.start_date).getTime())));
        const cutoff = new Date(now.getTime() - MISSED_AFTER_MINUTES * 60000);
        if (earliestStart > cutoff) {
            return { plans: activePlans.length, occurrences: 0 };
        }
        return this.reconcilePlans(activePlans, earliestStart, cutoff, now);
    }
    async reconcilePlans(plans, from, to, now) {
        const activePlans = plans.filter((plan) => plan.patient_medication?.is_active !== false);
        const patientMedicationIds = [
            ...new Set(activePlans.map((plan) => plan.patient_medication_id)),
        ];
        if (!patientMedicationIds.length)
            return { plans: 0, occurrences: 0 };
        const [intakes, existingOccurrences] = await Promise.all([
            this.intakeRepo.find({
                where: {
                    patient_medication_id: (0, typeorm_2.In)(patientMedicationIds),
                    expected_at: (0, typeorm_2.Between)(from, to),
                },
            }),
            this.adherenceRepo.find({
                where: {
                    patient_medication_id: (0, typeorm_2.In)(patientMedicationIds),
                    expected_at: (0, typeorm_2.Between)(from, to),
                },
            }),
        ]);
        const intakeByOccurrence = new Map(intakes.map((intake) => [
            occurrenceKey(intake.patient_medication_id, intake.expected_at),
            intake,
        ]));
        const existingByOccurrence = new Map(existingOccurrences.map((occurrence) => [
            occurrenceKey(occurrence.patient_medication_id, occurrence.expected_at),
            occurrence,
        ]));
        const missedCutoff = new Date(now.getTime() - MISSED_AFTER_MINUTES * 60000);
        const values = [];
        const newlyMissed = [];
        for (const plan of activePlans) {
            const timezone = plan.patient_medication?.patient?.timezone ?? 'UTC';
            const expectedTimes = (0, medicationOccurrence_util_1.generateMedicationOccurrences)(plan, from, to, timezone);
            for (const expectedAt of expectedTimes) {
                const key = occurrenceKey(plan.patient_medication_id, expectedAt);
                const intake = intakeByOccurrence.get(key);
                const existing = existingByOccurrence.get(key);
                let status;
                let takenAt = null;
                if (intake) {
                    status = (0, medication_adherence_contract_1.projectIntakeStatus)({
                        patientMedicationId: plan.patient_medication_id,
                        medicationPlanId: plan.plan_id,
                        expectedAt,
                        intakeStatus: intake.status,
                        takenAt: intake.taken_at,
                    });
                    takenAt = intake.taken_at;
                }
                else if (existing && finalizedStatuses.has(existing.status)) {
                    // Preserve legacy finalized projections until operational backfill.
                    status = existing.status;
                    takenAt = existing.taken_at;
                }
                else {
                    status =
                        expectedAt <= missedCutoff
                            ? adherence_status_enum_1.AdherenceStatus.MISSED
                            : adherence_status_enum_1.AdherenceStatus.PENDING;
                }
                if (status === adherence_status_enum_1.AdherenceStatus.MISSED &&
                    existing?.status !== adherence_status_enum_1.AdherenceStatus.MISSED) {
                    newlyMissed.push({
                        patientMedicationId: plan.patient_medication_id,
                        medicationPlanId: plan.plan_id,
                        patientId: plan.patient_medication?.patient_id ?? null,
                        expectedAt,
                    });
                }
                values.push({
                    patient_medication_id: plan.patient_medication_id,
                    medication_plan_id: plan.plan_id,
                    expected_at: expectedAt,
                    taken_at: takenAt,
                    status,
                });
            }
        }
        if (values.length) {
            await this.adherenceRepo
                .createQueryBuilder()
                .insert()
                .into(medication_adherence_entity_1.MedicationAdherence)
                .values(values)
                .orUpdate(['medication_plan_id', 'taken_at', 'status'], ['patient_medication_id', 'expected_at'])
                .execute();
        }
        for (const event of newlyMissed) {
            this.eventEmitter.emit('medication.missed', {
                ...event,
                detectedAt: now,
            });
        }
        return { plans: activePlans.length, occurrences: values.length };
    }
};
exports.MedicationOccurrenceReconciliationService = MedicationOccurrenceReconciliationService;
exports.MedicationOccurrenceReconciliationService = MedicationOccurrenceReconciliationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_plan_entity_1.MedicationPlan)),
    __param(1, (0, typeorm_1.InjectRepository)(medication_intake_log_entity_1.MedicationIntakeLog)),
    __param(2, (0, typeorm_1.InjectRepository)(medication_adherence_entity_1.MedicationAdherence)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository, typeof (_a = typeof event_emitter_1.EventEmitter2 !== "undefined" && event_emitter_1.EventEmitter2) === "function" ? _a : Object])
], MedicationOccurrenceReconciliationService);
