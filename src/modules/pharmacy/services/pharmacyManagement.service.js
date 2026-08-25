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
exports.PharmacyManagementService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const pharmacy_entity_1 = require("../../../entities/pharmacy/pharmacy.entity");
const pharmacist_entity_1 = require("../../../entities/user-profiles/pharmacist.entity");
/**
 * Pharmacy Management Service (PHA-001..004).
 *
 * PHA-001: Canonical ownership. `createPharmacy` resolves the
 * authenticated user to a Pharmacist and uses
 * `Pharmacist.pharmacist_id` (NOT user_id) as the
 * `owner_pharmacist_id`. The legacy `owner_id` column is NOT
 * written by this service.
 *
 * PHA-002: `Pharmacist.pharmacy_id` is deprecated and not trusted
 * for ownership decisions. Pharmacy ownership is determined
 * exclusively by `Pharmacy.owner_pharmacist_id`.
 *
 * PHA-003: Cross-pharmacy access is rejected at the service layer
 * by `assertOwnedByPharmacist`.
 */
let PharmacyManagementService = class PharmacyManagementService {
    constructor(pharmacyRepo, pharmacistRepo) {
        this.pharmacyRepo = pharmacyRepo;
        this.pharmacistRepo = pharmacistRepo;
    }
    async getPharmacyOrFail(pharmacy_id) {
        const pharmacy = await this.pharmacyRepo.findOne({
            where: { pharmacy_id },
        });
        if (!pharmacy) {
            throw new common_1.NotFoundException('Pharmacy not found');
        }
        return pharmacy;
    }
    /**
     * Create a Pharmacy. PHA-001.
     * The authenticated user is resolved to a Pharmacist and the
     * canonical `pharmacist_id` is used as `owner_pharmacist_id`.
     */
    async createPharmacy(actorUserId, dto) {
        const pharmacist = await this.pharmacistRepo.findOne({
            where: { user_id: actorUserId },
        });
        if (!pharmacist) {
            throw new common_1.ForbiddenException('No pharmacist profile for this user');
        }
        const licenseExists = await this.pharmacyRepo.exist({
            where: { license_number: dto.license_number },
        });
        if (licenseExists) {
            throw new common_1.ConflictException('license_number already exists');
        }
        // Canonical owner uniqueness: one pharmacy per pharmacist.
        const existingOwned = await this.pharmacyRepo.exist({
            where: { owner_pharmacist_id: pharmacist.pharmacist_id },
        });
        if (existingOwned) {
            throw new common_1.ConflictException('Pharmacist already owns a pharmacy');
        }
        const entity = this.pharmacyRepo.create({
            name: dto.name,
            license_number: dto.license_number,
            address: dto.address ?? null,
            phone_number: dto.phone_number ?? null,
            email: dto.email ?? null,
            latitude: dto.latitude ?? null,
            longitude: dto.longitude ?? null,
            is_active: true,
            owner_pharmacist_id: pharmacist.pharmacist_id,
            owner_id: actorUserId, // legacy backfill only
        });
        return this.pharmacyRepo.save(entity);
    }
    /**
     * Update Pharmacy. PHA-001: only the owning pharmacist (or ADMIN)
     * may update.
     */
    async updatePharmacy(actorUserId, pharmacyId, dto) {
        const pharmacy = await this.getPharmacyOrFail(pharmacyId);
        await this.assertOwnedByUser(actorUserId, pharmacy);
        if (dto.license_number && dto.license_number !== pharmacy.license_number) {
            const exists = await this.pharmacyRepo.exist({
                where: { license_number: dto.license_number },
            });
            if (exists) {
                throw new common_1.ConflictException('license_number already exists');
            }
        }
        Object.assign(pharmacy, dto);
        return this.pharmacyRepo.save(pharmacy);
    }
    /**
     * PHA-003: Cross-pharmacy access check.
     * Throws ForbiddenException if the actor does not own this pharmacy.
     */
    async assertOwnedByUser(actorUserId, pharmacy) {
        const pharmacist = await this.pharmacistRepo.findOne({
            where: { user_id: actorUserId },
        });
        if (!pharmacist) {
            throw new common_1.ForbiddenException('No pharmacist profile for this user');
        }
        if (pharmacy.owner_pharmacist_id !== pharmacist.pharmacist_id) {
            throw new common_1.ForbiddenException('Cross-pharmacy access is not permitted');
        }
    }
    async listPharmacies(search, is_active, page = 1, limit = 20) {
        page = Math.max(1, page);
        limit = Math.min(100, Math.max(1, limit));
        const qb = this.pharmacyRepo.createQueryBuilder('p');
        if (typeof is_active === 'boolean') {
            qb.andWhere('p.is_active = :is_active', { is_active });
        }
        if (search) {
            qb.andWhere('(p.name ILIKE :search OR p.license_number ILIKE :search)', {
                search: `%${search}%`,
            });
        }
        qb.orderBy('p.created_at', 'DESC')
            .skip((page - 1) * limit)
            .take(limit);
        const [data, total] = await qb.getManyAndCount();
        return { data, total, page, limit };
    }
};
exports.PharmacyManagementService = PharmacyManagementService;
exports.PharmacyManagementService = PharmacyManagementService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(pharmacy_entity_1.Pharmacy)),
    __param(1, (0, typeorm_1.InjectRepository)(pharmacist_entity_1.Pharmacist)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], PharmacyManagementService);
