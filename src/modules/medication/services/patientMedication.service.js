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
exports.PatientMedicationService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const drugInteraction_service_1 = require("./drugInteraction.service");
const drug_interaction_entity_1 = require("../../../entities/medication/drug-interaction.entity");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const medicationAdherenceAnalytics_service_1 = require("../../medication-adherence/services/medicationAdherenceAnalytics.service");
let PatientMedicationService = class PatientMedicationService {
    constructor(patientMedicationRepo, medicationRepo, drugInteractionService, adherenceAnalytics) {
        this.patientMedicationRepo = patientMedicationRepo;
        this.medicationRepo = medicationRepo;
        this.drugInteractionService = drugInteractionService;
        this.adherenceAnalytics = adherenceAnalytics;
    }
    isActiveMedicationUniqueViolation(error) {
        return (typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === '23505' &&
            (!('constraint' in error) ||
                error.constraint === 'UQ_patient_medications_active'));
    }
    duplicateActiveMedicationError() {
        return new common_1.ConflictException('This medication is already active for this patient');
    }
    async getPatientMedicationOrFail(patientId, patientMedicationId) {
        const entity = await this.patientMedicationRepo.findOne({
            where: {
                patient_id: patientId,
                patient_medication_id: patientMedicationId,
            },
            relations: ['medication'],
        });
        if (!entity) {
            throw new common_1.NotFoundException('Patient medication not found');
        }
        return entity;
    }
    async listPatientMedications(patientId, query) {
        const rawLimit = query.limit ?? 20;
        const rawOffset = query.offset ?? 0;
        const limit = Math.min(Math.max(Number(rawLimit) || 20, 1), 100);
        const offset = Math.max(Number(rawOffset) || 0, 0);
        const qb = this.patientMedicationRepo
            .createQueryBuilder('pm')
            .leftJoinAndSelect('pm.medication', 'med')
            .where('pm.patient_id = :patientId', { patientId });
        if (query.is_active !== undefined) {
            qb.andWhere('pm.is_active = :active', { active: query.is_active });
        }
        qb.orderBy('pm.created_at', 'DESC').skip(offset).take(limit);
        return qb.getMany();
    }
    async addPatientMedication(patientId, dto) {
        if (dto.medication_id) {
            const medication = await this.medicationRepo.findOne({
                where: { medication_id: dto.medication_id },
            });
            if (!medication) {
                throw new common_1.NotFoundException('Medication not found');
            }
            await this.ensureActiveMedicationIsNotDuplicate(patientId, dto.medication_id);
            const interactions = await this.drugInteractionService.checkInteractionsForNewMedication(patientId, dto.medication_id);
            const highSeverity = interactions.find((i) => i.severity === drug_interaction_entity_1.DrugInteractionSeverity.HIGH);
            if (highSeverity) {
                throw new common_1.ConflictException('This medication has a severe interaction with an existing medication');
            }
        }
        else if (dto.custom_name) {
            // Check duplicate custom medication
            const existing = await this.patientMedicationRepo
                .createQueryBuilder('pm')
                .where('pm.patient_id = :patientId', { patientId })
                .andWhere('pm.is_active = true')
                .andWhere('pm.medication_id IS NULL')
                .andWhere('LOWER(pm.custom_name) = LOWER(:custom_name)', { custom_name: dto.custom_name })
                .getOne();
            if (existing) {
                throw new common_1.ConflictException('Patient already has an active custom medication with this name');
            }
        }
        else {
            throw new common_1.ConflictException('Either medication_id or custom_name must be provided');
        }
        const entity = this.patientMedicationRepo.create({
            patient_id: patientId,
            medication_id: dto.medication_id || null,
            custom_name: dto.custom_name ?? null,
            is_active: dto.is_active ?? true,
            condition_state: dto.condition_state || 'CATALOG',
            condition_id: dto.condition_id || null,
            condition_custom: dto.condition_custom || null,
        });
        let saved;
        try {
            saved = await this.patientMedicationRepo.save(entity);
        }
        catch (error) {
            if (this.isActiveMedicationUniqueViolation(error)) {
                throw this.duplicateActiveMedicationError();
            }
            throw error;
        }
        return {
            medication: saved,
            interactionWarnings: interactions.filter((i) => i.severity !== drug_interaction_entity_1.DrugInteractionSeverity.HIGH),
        };
    }
    async updatePatientMedication(patientId, patientMedicationId, dto) {
        const entity = await this.getPatientMedicationOrFail(patientId, patientMedicationId);
        if (dto.medication_id !== undefined &&
            dto.medication_id !== entity.medication_id) {
            if (dto.medication_id) {
                const medication = await this.medicationRepo.findOne({
                    where: { medication_id: dto.medication_id },
                });
                if (!medication) {
                    throw new common_1.NotFoundException('Medication not found');
                }
                await this.ensureActiveMedicationIsNotDuplicate(patientId, dto.medication_id, patientMedicationId);
                const interactions = await this.drugInteractionService.checkInteractionsForNewMedication(patientId, dto.medication_id);
                const highSeverity = interactions.find((i) => i.severity === drug_interaction_entity_1.DrugInteractionSeverity.HIGH);
                if (highSeverity) {
                    throw new common_1.ConflictException('This medication has a severe interaction with an existing medication');
                }
            }
            entity.medication_id = dto.medication_id || null;
        }
        if (dto.custom_name !== undefined) {
            entity.custom_name = dto.custom_name || null;
        }
        if (dto.condition_state !== undefined) {
            entity.condition_state = dto.condition_state;
        }
        if (dto.condition_id !== undefined) {
            entity.condition_id = dto.condition_id || null;
        }
        if (dto.condition_custom !== undefined) {
            entity.condition_custom = dto.condition_custom || null;
        }
        if (dto.is_active !== undefined) {
            if (dto.is_active === true) {
                if (entity.medication_id) {
                    await this.ensureActiveMedicationIsNotDuplicate(patientId, entity.medication_id, patientMedicationId);
                }
                else if (entity.custom_name) {
                    const existing = await this.patientMedicationRepo
                        .createQueryBuilder('pm')
                        .where('pm.patient_id = :patientId', { patientId })
                        .andWhere('pm.is_active = true')
                        .andWhere('pm.medication_id IS NULL')
                        .andWhere('LOWER(pm.custom_name) = LOWER(:custom_name)', { custom_name: entity.custom_name })
                        .andWhere('pm.patient_medication_id != :id', { id: patientMedicationId })
                        .getOne();
                    if (existing) {
                        throw new common_1.ConflictException('Patient already has an active custom medication with this name');
                    }
                }
            }
            entity.is_active = dto.is_active;
        }
        try {
            return await this.patientMedicationRepo.save(entity);
        }
        catch (error) {
            if (this.isActiveMedicationUniqueViolation(error)) {
                throw this.duplicateActiveMedicationError();
            }
            throw error;
        }
    }
    /**
     * Safe delete
     * به جای حذف واقعی، دارو را غیرفعال می‌کنیم.
     */
    async deletePatientMedication(patientId, patientMedicationId) {
        const entity = await this.getPatientMedicationOrFail(patientId, patientMedicationId);
        entity.is_active = false;
        await this.patientMedicationRepo.save(entity);
        return { deleted: true };
    }
    /** Canonical adherence analytics delegated to MedicationAdherence projection. */
    async getMedicationAdherence(patientId, patientMedicationId, days = 30) {
        await this.getPatientMedicationOrFail(patientId, patientMedicationId);
        const numericDays = Number(days);
        if (!Number.isFinite(numericDays)) {
            throw new common_1.BadRequestException('days must be a valid number');
        }
        const safeDays = Math.min(Math.max(Math.floor(numericDays), 1), 365);
        const to = new Date();
        const from = new Date(to.getTime() - safeDays * 24 * 60 * 60 * 1000);
        const summary = await this.adherenceAnalytics.getPeriodSummary(patientMedicationId, from, to);
        const risk_level = summary.score >= 80 ? 'LOW' : summary.score >= 60 ? 'MEDIUM' : 'HIGH';
        return {
            period_days: safeDays,
            total_logs: summary.total,
            taken: summary.taken,
            late: summary.late,
            missed: summary.missed,
            skipped: summary.skipped,
            pending: summary.pending,
            adherence_rate: summary.score,
            adherence_status: summary.level,
            risk_level,
        };
    }
    async ensureActiveMedicationIsNotDuplicate(patientId, medicationId, excludePatientMedicationId) {
        const qb = this.patientMedicationRepo
            .createQueryBuilder('pm')
            .where('pm.patient_id = :patientId', { patientId })
            .andWhere('pm.medication_id = :medicationId', { medicationId })
            .andWhere('pm.is_active = true');
        if (excludePatientMedicationId) {
            qb.andWhere('pm.patient_medication_id != :excludeId', {
                excludeId: excludePatientMedicationId,
            });
        }
        const exists = await qb.getExists();
        if (exists) {
            throw this.duplicateActiveMedicationError();
        }
    }
};
exports.PatientMedicationService = PatientMedicationService;
exports.PatientMedicationService = PatientMedicationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_medication_entity_1.PatientMedication)),
    __param(1, (0, typeorm_1.InjectRepository)(medication_entity_1.Medication)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        drugInteraction_service_1.DrugInteractionService,
        medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService])
], PatientMedicationService);
