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
var MedicationIntakeService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationIntakeService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const medicationIntakeStatus_enum_1 = require("../utils/medicationIntakeStatus.enum");
const patientMedication_service_1 = require("./patientMedication.service");
const medicationStreak_service_1 = require("./medicationStreak.service");
const medicationDepletion_service_1 = require("./medicationDepletion.service");
const medicationAdherence_service_1 = require("../../medication-adherence/services/medicationAdherence.service");
let MedicationIntakeService = MedicationIntakeService_1 = class MedicationIntakeService {
    constructor(intakeLogRepo, patientMedicationService, streakService, depletionService, adherenceSyncService) {
        this.intakeLogRepo = intakeLogRepo;
        this.patientMedicationService = patientMedicationService;
        this.streakService = streakService;
        this.depletionService = depletionService;
        this.adherenceSyncService = adherenceSyncService;
        this.logger = new common_1.Logger(MedicationIntakeService_1.name);
    }
    async recordIntake(patientId, dto) {
        const pm = await this.patientMedicationService.getPatientMedicationOrFail(patientId, dto.patient_medication_id);
        if (!pm.is_active) {
            throw new common_1.BadRequestException('Medication is not active');
        }
        const mappedStatus = dto.status ?? medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN;
        const takenAt = mappedStatus === medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN
            ? dto.taken_at
                ? new Date(dto.taken_at)
                : new Date()
            : dto.taken_at
                ? new Date(dto.taken_at)
                : null;
        const expectedAt = dto.expected_at
            ? new Date(dto.expected_at)
            : dto.scheduled_time
                ? new Date(dto.scheduled_time)
                : (takenAt ?? new Date());
        const scheduledTime = dto.scheduled_time
            ? new Date(dto.scheduled_time)
            : null;
        const log = await this.intakeLogRepo.manager.transaction(async (manager) => {
            const duplicateExists = await manager.exists(medication_intake_log_entity_1.MedicationIntakeLog, {
                where: {
                    patient_medication_id: pm.patient_medication_id,
                    expected_at: expectedAt,
                },
            });
            if (duplicateExists) {
                throw new common_1.ConflictException('Intake log for this expected time already exists');
            }
            const createdLog = manager.create(medication_intake_log_entity_1.MedicationIntakeLog, {
                patient_medication_id: pm.patient_medication_id,
                medication_plan_id: dto.medication_plan_id ?? null,
                taken_at: takenAt,
                expected_at: expectedAt,
                scheduled_time: scheduledTime,
                status: mappedStatus,
                dose_taken: dto.dose_taken ?? null,
                note: dto.note ?? null,
            });
            await manager.save(createdLog);
            if (mappedStatus === medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN) {
                const inventory = await manager.findOne(medication_inventory_entity_1.MedicationInventory, {
                    where: { patient_medication_id: pm.patient_medication_id },
                });
                if (inventory) {
                    if (inventory.remaining_count <= 0) {
                        throw new common_1.BadRequestException('Medication inventory is empty');
                    }
                    const decrementAmount = dto.dose_taken && dto.dose_taken > 0 ? dto.dose_taken : 1;
                    inventory.remaining_count = Math.max(0, inventory.remaining_count - decrementAmount);
                    inventory.last_taken_at = createdLog.taken_at ?? takenAt;
                    await manager.save(inventory);
                }
            }
            return createdLog;
        });
        let adherenceStatus = null;
        try {
            const projection = await this.adherenceSyncService.syncFromIntake(log);
            adherenceStatus =
                projection.synced && 'status' in projection
                    ? (projection.status ?? null)
                    : null;
        }
        catch (error) {
            this.logger.error(`Adherence projection sync failed for intake ${log.log_id}`, error instanceof Error ? error.stack : String(error));
        }
        if (mappedStatus === medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN && log.taken_at) {
            try {
                await this.streakService.recordDose(pm.patient_medication_id, log.taken_at);
            }
            catch (error) {
                this.logger.error(`Streak update failed for patientMedication ${pm.patient_medication_id}`, error instanceof Error ? error.stack : String(error));
            }
        }
        try {
            await this.depletionService.updatePrediction(dto.patient_medication_id);
        }
        catch (error) {
            this.logger.error(`Depletion prediction update failed for patientMedication ${dto.patient_medication_id}`, error instanceof Error ? error.stack : String(error));
        }
        return { ...log, adherence_status: adherenceStatus };
    }
    async listIntakeLogs(patientId, patientMedicationId, query) {
        await this.patientMedicationService.getPatientMedicationOrFail(patientId, patientMedicationId);
        const qb = this.intakeLogRepo
            .createQueryBuilder('log')
            .where('log.patient_medication_id = :pm', {
            pm: patientMedicationId,
        });
        if (query?.status) {
            qb.andWhere('log.status = :status', { status: query.status });
        }
        if (query?.from) {
            qb.andWhere('log.expected_at >= :from', { from: new Date(query.from) });
        }
        if (query?.to) {
            qb.andWhere('log.expected_at <= :to', { to: new Date(query.to) });
        }
        qb.orderBy('log.expected_at', 'DESC').take(Math.min(query?.limit ?? 50, 100));
        return qb.getMany();
    }
};
exports.MedicationIntakeService = MedicationIntakeService;
exports.MedicationIntakeService = MedicationIntakeService = MedicationIntakeService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_intake_log_entity_1.MedicationIntakeLog)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        patientMedication_service_1.PatientMedicationService,
        medicationStreak_service_1.MedicationStreakService,
        medicationDepletion_service_1.MedicationDepletionService,
        medicationAdherence_service_1.MedicationAdherenceSyncService])
], MedicationIntakeService);
