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
var RefillRequestService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.RefillRequestService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const refill_request_entity_1 = require("../../../entities/medication/refill-request.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
const patientMedication_service_1 = require("./patientMedication.service");
let RefillRequestService = RefillRequestService_1 = class RefillRequestService {
    constructor(refillRequestRepo, inventoryRepo, patientMedicationService, reminderCore, dataSource) {
        this.refillRequestRepo = refillRequestRepo;
        this.inventoryRepo = inventoryRepo;
        this.patientMedicationService = patientMedicationService;
        this.reminderCore = reminderCore;
        this.dataSource = dataSource;
        this.logger = new common_1.Logger(RefillRequestService_1.name);
    }
    isPendingUniqueViolation(error) {
        return (typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === '23505' &&
            (!('constraint' in error) ||
                error.constraint === 'UQ_refill_requests_pending_patient_medication'));
    }
    async createRefillRequest(patientId, dto) {
        const pm = await this.patientMedicationService.getPatientMedicationOrFail(patientId, dto.patient_medication_id);
        if (!pm.is_active) {
            throw new common_1.BadRequestException('Cannot request refill for inactive medication');
        }
        const hasPending = await this.refillRequestRepo.exist({
            where: {
                patient_medication_id: pm.patient_medication_id,
                status: 'PENDING',
            },
        });
        if (hasPending) {
            throw new common_1.ConflictException('There is already a pending refill request for this medication');
        }
        let saved = null;
        let inventoryIdToCancelReminder = null;
        try {
            await this.dataSource.transaction(async (manager) => {
                saved = await manager.save(refill_request_entity_1.RefillRequest, manager.create(refill_request_entity_1.RefillRequest, {
                    patient_id: patientId,
                    patient_medication_id: pm.patient_medication_id,
                    pharmacy_id: dto.pharmacy_id ?? null,
                    status: 'PENDING',
                    note: dto.note ?? null,
                }));
                const inventory = await manager.findOne(medication_inventory_entity_1.MedicationInventory, {
                    where: { patient_medication_id: pm.patient_medication_id },
                });
                if (inventory) {
                    inventory.refill_in_progress = true;
                    inventory.last_updated_count = new Date();
                    await manager.save(medication_inventory_entity_1.MedicationInventory, inventory);
                    inventoryIdToCancelReminder = inventory.inventory_id;
                }
            });
        }
        catch (error) {
            if (this.isPendingUniqueViolation(error)) {
                throw new common_1.ConflictException('There is already a pending refill request for this medication');
            }
            throw error;
        }
        if (!saved) {
            // PH3-QA-01: Was `throw new Error(...)`. Internal data
            // inconsistency — should surface as 500, not generic 500
            // via Nest's default error handler.
            throw new common_1.InternalServerErrorException('Refill request transaction produced no row');
        }
        if (inventoryIdToCancelReminder) {
            await this.cancelRefillReminderSafely(inventoryIdToCancelReminder);
        }
        else {
            this.logger.warn(`No inventory found for patient_medication_id=${pm.patient_medication_id}; refill reminder was not cancelled`);
        }
        return saved;
    }
    async cancelRefillReminderSafely(inventoryId) {
        try {
            await this.reminderCore.cancelReminderByEntity('medication_refill', inventoryId);
        }
        catch (error) {
            this.logger.error(`Failed to cancel refill reminder for inventory ${inventoryId}`, error instanceof Error ? error.stack : String(error));
        }
    }
};
exports.RefillRequestService = RefillRequestService;
exports.RefillRequestService = RefillRequestService = RefillRequestService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(refill_request_entity_1.RefillRequest)),
    __param(1, (0, typeorm_1.InjectRepository)(medication_inventory_entity_1.MedicationInventory)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        patientMedication_service_1.PatientMedicationService,
        reminderCore_service_1.ReminderCoreService,
        typeorm_2.DataSource])
], RefillRequestService);
