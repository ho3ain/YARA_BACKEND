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
exports.PharmacyBranchService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const pharmacy_branch_entity_1 = require("../../../entities/pharmacy/pharmacy-branch.entity");
const pharmacyManagement_service_1 = require("./pharmacyManagement.service");
/**
 * PharmacyBranch Service (PHA-003).
 *
 * Cross-pharmacy branch creation is rejected by the parent service.
 * Branches are owned by exactly one Pharmacy; the parent_id FK
 * is required.
 */
let PharmacyBranchService = class PharmacyBranchService {
    constructor(branchRepo, pharmacyService) {
        this.branchRepo = branchRepo;
        this.pharmacyService = pharmacyService;
    }
    async createBranch(actorUserId, dto) {
        const pharmacy = await this.pharmacyService.getPharmacyOrFail(dto.pharmacy_id);
        // PHA-003: only the owning pharmacist may create branches.
        await this.pharmacyService.assertOwnedByUser(actorUserId, pharmacy);
        const branch = this.branchRepo.create({
            pharmacy_id: dto.pharmacy_id,
            branch_name: dto.branch_name,
            address: dto.address ?? null,
            phone_number: dto.phone_number ?? null,
            latitude: dto.latitude ?? null,
            longitude: dto.longitude ?? null,
        });
        return this.branchRepo.save(branch);
    }
    async listBranchesByPharmacy(pharmacy_id) {
        return this.branchRepo.find({
            where: { pharmacy_id },
            order: { created_at: 'DESC' },
        });
    }
};
exports.PharmacyBranchService = PharmacyBranchService;
exports.PharmacyBranchService = PharmacyBranchService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(pharmacy_branch_entity_1.PharmacyBranch)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        pharmacyManagement_service_1.PharmacyManagementService])
], PharmacyBranchService);
