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
var MedicationInventoryService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationInventoryService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const patientMedication_service_1 = require("./patientMedication.service");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
let MedicationInventoryService = MedicationInventoryService_1 = class MedicationInventoryService {
    constructor(medicationInventoryRepo, patientMedicationService, reminderCore, dataSource) {
        this.medicationInventoryRepo = medicationInventoryRepo;
        this.patientMedicationService = patientMedicationService;
        this.reminderCore = reminderCore;
        this.dataSource = dataSource;
        this.logger = new common_1.Logger(MedicationInventoryService_1.name);
    }
    async upsertInventory(patientId, dto) {
        const pm = await this.patientMedicationService.getPatientMedicationOrFail(patientId, dto.patient_medication_id);
        this.assertValidInventoryPayload(dto.initial_count, dto.remaining_count, dto.refill_threshold);
        let inv = await this.medicationInventoryRepo.findOne({
            where: {
                patient_medication_id: pm.patient_medication_id,
            },
            relations: ['patient_medication'],
        });
        if (!inv) {
            inv = this.medicationInventoryRepo.create({
                patient_medication_id: pm.patient_medication_id,
                initial_count: dto.initial_count,
                remaining_count: dto.remaining_count ?? dto.initial_count,
                refill_threshold: dto.refill_threshold ?? 5,
            });
        }
        else {
            const nextInitialCount = dto.initial_count;
            const nextRemainingCount = dto.remaining_count !== undefined
                ? dto.remaining_count
                : inv.remaining_count;
            const nextRefillThreshold = dto.refill_threshold !== undefined
                ? dto.refill_threshold
                : inv.refill_threshold;
            this.assertValidInventoryPayload(nextInitialCount, nextRemainingCount, nextRefillThreshold);
            inv.initial_count = nextInitialCount;
            inv.remaining_count = nextRemainingCount;
            inv.refill_threshold = nextRefillThreshold;
            inv.last_updated_count = new Date();
        }
        const saved = await this.medicationInventoryRepo.save(inv);
        await this.handleRefillState(saved, pm.patient_id);
        return saved;
    }
    async consumeMedication(patientMedicationId, quantity) {
        if (!Number.isInteger(quantity) || quantity <= 0) {
            throw new common_1.BadRequestException('Quantity must be a positive integer');
        }
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        try {
            const inventory = await queryRunner.manager
                .createQueryBuilder(medication_inventory_entity_1.MedicationInventory, 'inv')
                .leftJoinAndSelect('inv.patient_medication', 'pm')
                .setLock('pessimistic_write')
                .where('inv.patient_medication_id = :id', { id: patientMedicationId })
                .getOne();
            if (!inventory) {
                throw new common_1.NotFoundException('Inventory not found');
            }
            if (inventory.remaining_count < quantity) {
                throw new common_1.BadRequestException('Not enough medication remaining');
            }
            inventory.remaining_count -= quantity;
            inventory.last_taken_at = new Date();
            inventory.last_updated_count = new Date();
            await queryRunner.manager.save(inventory);
            await queryRunner.commitTransaction();
            const patientId = inventory.patient_medication?.patient_id;
            if (patientId) {
                await this.handleRefillState(inventory, patientId);
            }
            else {
                this.logger.warn(`patient_id was not available for inventory ${inventory.inventory_id}`);
            }
            return inventory;
        }
        catch (err) {
            await queryRunner.rollbackTransaction();
            throw err;
        }
        finally {
            await queryRunner.release();
        }
    }
    async getInventory(patientId, patientMedicationId) {
        await this.patientMedicationService.getPatientMedicationOrFail(patientId, patientMedicationId);
        const inv = await this.medicationInventoryRepo.findOne({
            where: {
                patient_medication_id: patientMedicationId,
            },
            relations: ['patient_medication'],
        });
        if (!inv)
            throw new common_1.NotFoundException('Inventory not found');
        return inv;
    }
    async handleRefillState(inventory, patientId) {
        const activeReminder = await this.reminderCore.findActiveReminder('medication_refill', inventory.inventory_id);
        const shouldTrigger = inventory.remaining_count <= inventory.refill_threshold;
        if (shouldTrigger) {
            if (activeReminder) {
                return;
            }
            await this.createRefillReminder(inventory, patientId);
            return;
        }
        if (activeReminder) {
            await this.cancelExistingRefillReminder(inventory);
        }
    }
    async createRefillReminder(inventory, patientId) {
        await this.reminderCore.createReminder({
            patient_id: patientId,
            entity_type: 'medication_refill',
            entity_id: inventory.inventory_id,
            timezone: 'UTC',
            schedule_config: {
                type: 'once',
            },
        });
    }
    async cancelExistingRefillReminder(inventory) {
        await this.reminderCore.cancelReminderByEntity('medication_refill', inventory.inventory_id);
    }
    assertValidInventoryPayload(initialCount, remainingCount, refillThreshold) {
        if (!Number.isInteger(initialCount) || initialCount < 1) {
            throw new common_1.BadRequestException('initial_count must be a positive integer');
        }
        if (remainingCount !== undefined) {
            if (!Number.isInteger(remainingCount) || remainingCount < 0) {
                throw new common_1.BadRequestException('remaining_count must be a non-negative integer');
            }
            if (remainingCount > initialCount) {
                throw new common_1.BadRequestException('remaining_count cannot be greater than initial_count');
            }
        }
        if (refillThreshold !== undefined) {
            if (!Number.isInteger(refillThreshold) || refillThreshold < 0) {
                throw new common_1.BadRequestException('refill_threshold must be a non-negative integer');
            }
            if (refillThreshold > initialCount) {
                throw new common_1.BadRequestException('refill_threshold cannot be greater than initial_count');
            }
        }
    }
};
exports.MedicationInventoryService = MedicationInventoryService;
exports.MedicationInventoryService = MedicationInventoryService = MedicationInventoryService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_inventory_entity_1.MedicationInventory)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        patientMedication_service_1.PatientMedicationService,
        reminderCore_service_1.ReminderCoreService,
        typeorm_2.DataSource])
], MedicationInventoryService);
