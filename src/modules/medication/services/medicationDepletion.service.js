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
var MedicationDepletionService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationDepletionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const medication_intake_log_entity_1 = require("../../../entities/medication/medication-intake-log.entity");
const depletionCalculator_util_1 = require("../utils/depletionCalculator.util");
const medicationRefillIntelligence_service_1 = require("./medicationRefillIntelligence.service");
const medicationIntakeStatus_enum_1 = require("../utils/medicationIntakeStatus.enum");
let MedicationDepletionService = MedicationDepletionService_1 = class MedicationDepletionService {
    constructor(inventoryRepo, intakeLogRepo, refillIntelligence) {
        this.inventoryRepo = inventoryRepo;
        this.intakeLogRepo = intakeLogRepo;
        this.refillIntelligence = refillIntelligence;
        this.logger = new common_1.Logger(MedicationDepletionService_1.name);
    }
    async updatePrediction(patientMedicationId) {
        const inventory = await this.inventoryRepo.findOne({
            where: {
                patient_medication_id: patientMedicationId,
            },
            relations: ['patient_medication'],
        });
        if (!inventory)
            return null;
        if (inventory.remaining_count <= 0) {
            const now = new Date();
            inventory.depletion_estimated_at = now;
            await this.inventoryRepo.save(inventory);
            if (!inventory.refill_in_progress) {
                await this.safeEvaluateInventory(inventory);
            }
            return now;
        }
        const lookbackDays = 14;
        const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
        const takenLogsCount = await this.intakeLogRepo.count({
            where: {
                patient_medication_id: patientMedicationId,
                status: medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
                taken_at: (0, typeorm_2.MoreThanOrEqual)(since),
            },
        });
        const dailyRate = depletionCalculator_util_1.DepletionCalculator.calculateDailyRate(takenLogsCount, lookbackDays);
        if (!dailyRate || dailyRate <= 0) {
            return null;
        }
        const depletionDate = depletionCalculator_util_1.DepletionCalculator.estimateDepletionDate(inventory.remaining_count, dailyRate);
        inventory.depletion_estimated_at = depletionDate;
        await this.inventoryRepo.save(inventory);
        if (!inventory.refill_in_progress) {
            await this.safeEvaluateInventory(inventory);
        }
        return depletionDate;
    }
    async getPredictionSummary(patientMedicationId) {
        const depletionDate = await this.updatePrediction(patientMedicationId);
        const inventory = await this.inventoryRepo.findOne({
            where: { patient_medication_id: patientMedicationId },
            relations: ['patient_medication'],
        });
        if (!inventory) {
            return null;
        }
        if (!depletionDate) {
            return {
                patient_medication_id: patientMedicationId,
                remaining_count: inventory.remaining_count,
                depletion_estimated_at: inventory.depletion_estimated_at,
                remaining_days: null,
                refill_in_progress: inventory.refill_in_progress,
                prediction_confidence: 'LOW',
            };
        }
        const ms = depletionDate.getTime() - Date.now();
        const remaining_days = Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
        let prediction_confidence = 'MEDIUM';
        if (remaining_days <= 3)
            prediction_confidence = 'HIGH';
        if (remaining_days > 30)
            prediction_confidence = 'LOW';
        return {
            patient_medication_id: patientMedicationId,
            remaining_count: inventory.remaining_count,
            depletion_estimated_at: depletionDate,
            remaining_days,
            refill_in_progress: inventory.refill_in_progress,
            prediction_confidence,
        };
    }
    async safeEvaluateInventory(inventory) {
        try {
            await this.refillIntelligence.evaluateInventory(inventory);
        }
        catch (error) {
            this.logger.error(`Refill intelligence failed for inventory ${inventory.inventory_id}`, error instanceof Error ? error.stack : String(error));
        }
    }
};
exports.MedicationDepletionService = MedicationDepletionService;
exports.MedicationDepletionService = MedicationDepletionService = MedicationDepletionService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_inventory_entity_1.MedicationInventory)),
    __param(1, (0, typeorm_1.InjectRepository)(medication_intake_log_entity_1.MedicationIntakeLog)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        medicationRefillIntelligence_service_1.MedicationRefillIntelligenceService])
], MedicationDepletionService);
