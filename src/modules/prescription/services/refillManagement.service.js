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
exports.RefillManagementService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const refill_request_entity_1 = require("src/entities/medication/refill-request.entity");
const typeorm_2 = require("typeorm");
const pharmacistContext_service_1 = require("./pharmacistContext.service");
let RefillManagementService = class RefillManagementService {
    constructor(pharmacistContext, refillRequestRepo) {
        this.pharmacistContext = pharmacistContext;
        this.refillRequestRepo = refillRequestRepo;
    }
    async getPharmacistRefillRequests(pharmacistUserId, status) {
        const pharmacist = await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);
        const qb = this.refillRequestRepo
            .createQueryBuilder('rr')
            .where('rr.pharmacy_id = :pharmacyId', {
            pharmacyId: pharmacist.pharmacy_id,
        })
            .leftJoinAndSelect('rr.patient_medication', 'pm');
        if (status)
            qb.andWhere('rr.status = :status', { status });
        qb.orderBy('rr.created_at', 'DESC');
        const data = await qb.getMany();
        return { pharmacist_id: pharmacistUserId, data };
    }
    async approveRefill(pharmacistUserId, refillId, note) {
        const pharmacist = await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);
        const refill = await this.refillRequestRepo.findOne({
            where: { id: refillId },
        });
        if (!refill)
            throw new common_1.NotFoundException('Refill request not found');
        if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
            throw new common_1.ForbiddenException('Access denied');
        }
        refill.status = 'APPROVED';
        refill.note = note ?? refill.note ?? null;
        await this.refillRequestRepo.save(refill);
        return { success: true, data: refill };
    }
    async rejectRefill(pharmacistUserId, refillId, note) {
        const pharmacist = await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);
        const refill = await this.refillRequestRepo.findOne({
            where: { id: refillId },
        });
        if (!refill)
            throw new common_1.NotFoundException('Refill request not found');
        if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
            throw new common_1.ForbiddenException('Access denied');
        }
        refill.status = 'REJECTED';
        refill.note = note ?? refill.note ?? null;
        await this.refillRequestRepo.save(refill);
        return { success: true, data: refill };
    }
    async fulfillRefill(pharmacistUserId, refillId, note) {
        const pharmacist = await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);
        const refill = await this.refillRequestRepo.findOne({
            where: { id: refillId },
        });
        if (!refill)
            throw new common_1.NotFoundException('Refill request not found');
        if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
            throw new common_1.ForbiddenException('Access denied');
        }
        refill.status = 'FULFILLED';
        refill.note = note ?? refill.note ?? null;
        await this.refillRequestRepo.save(refill);
        return { success: true, data: refill };
    }
};
exports.RefillManagementService = RefillManagementService;
exports.RefillManagementService = RefillManagementService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, typeorm_1.InjectRepository)(refill_request_entity_1.RefillRequest)),
    __metadata("design:paramtypes", [pharmacistContext_service_1.PharmacistContextService,
        typeorm_2.Repository])
], RefillManagementService);
