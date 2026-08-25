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
exports.RefillDetectionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const medication_inventory_entity_1 = require("src/entities/medication/medication-inventory.entity");
const refill_request_entity_1 = require("src/entities/medication/refill-request.entity");
const typeorm_2 = require("typeorm");
let RefillDetectionService = class RefillDetectionService {
    constructor(inventoryRepo, refillRequestRepo) {
        this.inventoryRepo = inventoryRepo;
        this.refillRequestRepo = refillRequestRepo;
    }
    async detectRefillNeeds(dto) {
        const thresholdPercentage = dto.thresholdPercentage ?? 20;
        const thresholdCount = dto.thresholdCount ?? 5;
        const inventories = await this.inventoryRepo.find({
            relations: ['patient_medication'],
        });
        const candidates = inventories.filter((inv) => {
            const initial = Number(inv.initial_count ?? 0);
            const remaining = Number(inv.remaining_count ?? 0);
            const percent = (remaining / initial) * 100;
            return remaining <= thresholdCount || percent <= thresholdPercentage;
        });
        if (!candidates.length)
            return { success: true, created: 0 };
        const ids = candidates.map((i) => i.patient_medication_id);
        const existing = await this.refillRequestRepo.find({
            where: { patient_medication_id: (0, typeorm_2.In)(ids), status: 'PENDING' },
            select: ['patient_medication_id'],
        });
        const existingSet = new Set(existing.map((r) => r.patient_medication_id));
        const refillEntities = candidates
            .filter((inv) => !existingSet.has(inv.patient_medication_id))
            .map((inv) => this.refillRequestRepo.create({
            patient_id: inv.patient_medication?.patient_id,
            patient_medication_id: inv.patient_medication_id,
            pharmacy_id: null,
            status: 'PENDING',
        }));
        if (!refillEntities.length)
            return { success: true, created: 0 };
        const result = await this.refillRequestRepo
            .createQueryBuilder()
            .insert()
            .into(refill_request_entity_1.RefillRequest)
            .values(refillEntities)
            .orIgnore()
            .execute();
        return { success: true, created: result.identifiers.length };
    }
};
exports.RefillDetectionService = RefillDetectionService;
exports.RefillDetectionService = RefillDetectionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(medication_inventory_entity_1.MedicationInventory)),
    __param(1, (0, typeorm_1.InjectRepository)(refill_request_entity_1.RefillRequest)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], RefillDetectionService);
