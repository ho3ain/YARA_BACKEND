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
exports.PharmacyController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const pharmacyManagement_service_1 = require("../services/pharmacyManagement.service");
const create_pharmacy_dto_1 = require("../dto/create-pharmacy.dto");
const update_pharmacy_dto_1 = require("../dto/update-pharmacy.dto");
const list_pharmacies_query_dto_1 = require("../dto/list-pharmacies-query.dto");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
let PharmacyController = class PharmacyController {
    constructor(pharmacyService) {
        this.pharmacyService = pharmacyService;
    }
    /**
     * Create a pharmacy. Only ADMIN or PHARMACIST may create. The
     * canonical owner identity is `Pharmacist.pharmacist_id` (PHA-001).
     */
    async createPharmacy(user, dto) {
        return this.pharmacyService.createPharmacy(user.user_id, dto);
    }
    async updatePharmacy(user, pharmacyId, dto) {
        return this.pharmacyService.updatePharmacy(user.user_id, pharmacyId, dto);
    }
    /**
     * List pharmacies. The list is open to any authenticated user
     * (e.g. for patient-side search). Sensitive details are not
     * exposed through this endpoint.
     */
    async list(query) {
        return this.pharmacyService.listPharmacies(query.search, query.is_active, query.page, query.limit);
    }
};
exports.PharmacyController = PharmacyController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.PHARMACIST),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_pharmacy_dto_1.CreatePharmacyDto]),
    __metadata("design:returntype", Promise)
], PharmacyController.prototype, "createPharmacy", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Patch)(':pharmacy_id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.PHARMACIST),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('pharmacy_id')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, update_pharmacy_dto_1.UpdatePharmacyDto]),
    __metadata("design:returntype", Promise)
], PharmacyController.prototype, "updatePharmacy", null);
__decorate([
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.PHARMACIST, user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.CAREGIVER),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [list_pharmacies_query_dto_1.ListPharmaciesQueryDto]),
    __metadata("design:returntype", Promise)
], PharmacyController.prototype, "list", null);
exports.PharmacyController = PharmacyController = __decorate([
    (0, swagger_1.ApiTags)('pharmacy'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('pharmacy'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [pharmacyManagement_service_1.PharmacyManagementService])
], PharmacyController);
