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
var MedicationRefillIntelligenceService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationRefillIntelligenceService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const medication_inventory_entity_1 = require("../../../entities/medication/medication-inventory.entity");
const reminderCore_service_1 = require("../../reminder-core/services/reminderCore.service");
const medicationRefillPolicy_service_1 = require("./medicationRefillPolicy.service");
let MedicationRefillIntelligenceService = MedicationRefillIntelligenceService_1 = class MedicationRefillIntelligenceService {
    constructor(inventoryRepo, reminderCore, policy) {
        this.inventoryRepo = inventoryRepo;
        this.reminderCore = reminderCore;
        this.policy = policy;
        this.logger = new common_1.Logger(MedicationRefillIntelligenceService_1.name);
    }
    async evaluateInventory(inventory) {
        if (!inventory.depletion_estimated_at) {
            return;
        }
        const shouldTrigger = this.policy.shouldTriggerRefill(inventory.depletion_estimated_at);
        const activeReminder = await this.reminderCore.findActiveReminder('medication_refill', inventory.inventory_id);
        if (!shouldTrigger) {
            if (activeReminder) {
                await this.reminderCore.cancelReminderByEntity('medication_refill', inventory.inventory_id);
            }
            return;
        }
        if (activeReminder) {
            return;
        }
        await this.reminderCore.createReminder({
            patient_id: inventory.patient_medication.patient_id,
            entity_type: 'medication_refill',
            entity_id: inventory.inventory_id,
            timezone: 'UTC',
            schedule_config: {
                type: 'once',
            },
        });
    }
    async evaluateAll() {
        const inventories = await this.inventoryRepo.find({
            relations: ['patient_medication'],
        });
        for (const inv of inventories) {
            try {
                await this.evaluateInventory(inv);
            }
            catch (error) {
                this.logger.error(`Failed to evaluate inventory ${inv.inventory_id}`, error instanceof Error ? error.stack : String(error));
            }
        }
    }
};
exports.MedicationRefillIntelligenceService = MedicationRefillIntelligenceService;
exports.MedicationRefillIntelligenceService = MedicationRefillIntelligenceService = MedicationRefillIntelligenceService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_inventory_entity_1.MedicationInventory)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        reminderCore_service_1.ReminderCoreService,
        medicationRefillPolicy_service_1.MedicationRefillPolicyService])
], MedicationRefillIntelligenceService);
