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
exports.PharmacistPrescriptionController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const prescriptionManagement_service_1 = require("../services/prescriptionManagement.service");
const create_prescription_dto_1 = require("../dto/create-prescription.dto");
const search_prescription_dto_1 = require("../dto/search-prescription.dto");
const jwt_auth_guard_1 = require("../../auth/guards/jwt-auth.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let PharmacistPrescriptionController = class PharmacistPrescriptionController {
    constructor(prescriptionService) {
        this.prescriptionService = prescriptionService;
    }
    createPrescription(actor, dto) {
        return this.prescriptionService.createPrescription(actor.user_id, dto);
    }
    searchPharmacistPrescriptions(actor, dto) {
        return this.prescriptionService.searchPharmacistPrescriptions(actor.user_id, dto);
    }
};
exports.PharmacistPrescriptionController = PharmacistPrescriptionController;
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_prescription_dto_1.CreatePrescriptionDto]),
    __metadata("design:returntype", void 0)
], PharmacistPrescriptionController.prototype, "createPrescription", null);
__decorate([
    (0, common_1.Get)('search'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, search_prescription_dto_1.SearchPrescriptionsDto]),
    __metadata("design:returntype", void 0)
], PharmacistPrescriptionController.prototype, "searchPharmacistPrescriptions", null);
exports.PharmacistPrescriptionController = PharmacistPrescriptionController = __decorate([
    (0, swagger_1.ApiTags)('prescription'),
    (0, common_1.Controller)('pharmacist/prescriptions'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __metadata("design:paramtypes", [prescriptionManagement_service_1.PrescriptionManagementService])
], PharmacistPrescriptionController);
