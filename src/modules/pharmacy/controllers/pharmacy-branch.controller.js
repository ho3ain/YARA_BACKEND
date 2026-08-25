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
exports.PharmacyBranchController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const pharmacyBranch_service_1 = require("../services/pharmacyBranch.service");
const create_branch_dto_1 = require("../dto/create-branch.dto");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
let PharmacyBranchController = class PharmacyBranchController {
    constructor(branchService) {
        this.branchService = branchService;
    }
    /**
     * Create a branch. Only ADMIN or the owning PHARMACIST may create.
     * PHA-003: the branch is scoped to a Pharmacy; cross-pharmacy
     * creation is rejected by the service.
     */
    async createBranch(user, dto) {
        return this.branchService.createBranch(user.user_id, dto);
    }
    async listBranchesByPharmacy(user, pharmacyId) {
        void user;
        return this.branchService.listBranchesByPharmacy(pharmacyId);
    }
};
exports.PharmacyBranchController = PharmacyBranchController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.PHARMACIST),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_branch_dto_1.CreatePharmacyBranchDto]),
    __metadata("design:returntype", Promise)
], PharmacyBranchController.prototype, "createBranch", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('by-pharmacy/:pharmacy_id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.PHARMACIST, user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.CAREGIVER),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('pharmacy_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PharmacyBranchController.prototype, "listBranchesByPharmacy", null);
exports.PharmacyBranchController = PharmacyBranchController = __decorate([
    (0, swagger_1.ApiTags)('pharmacy-branch'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('pharmacy/branch'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [pharmacyBranch_service_1.PharmacyBranchService])
], PharmacyBranchController);
