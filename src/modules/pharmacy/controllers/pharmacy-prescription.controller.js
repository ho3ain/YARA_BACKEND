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
exports.PharmacyPrescriptionController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const pharmacyPrescription_service_1 = require("../services/pharmacyPrescription.service");
const prescriptionStatus_service_1 = require("../services/prescriptionStatus.service");
const prescriptionManagement_service_1 = require("../../prescription/services/prescriptionManagement.service");
const create_prescription_with_items_dto_1 = require("../dto/create-prescription-with-items.dto");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
/**
 * Pharmacy-side Prescription Controller.
 *
 * PRE-001: This controller is a thin wrapper around the canonical
 * Prescription module. It does NOT create its own state machine.
 * The PrescriptionModule is the lifecycle owner.
 *
 * Authorization: PHARMACIST only. Cross-pharmacy access is
 * rejected by the underlying services.
 */
let PharmacyPrescriptionController = class PharmacyPrescriptionController {
    constructor(pharmacyPrescriptionService, statusService, canonicalPrescriptionService) {
        this.pharmacyPrescriptionService = pharmacyPrescriptionService;
        this.statusService = statusService;
        this.canonicalPrescriptionService = canonicalPrescriptionService;
    }
    /**
     * Create a prescription. The canonical path goes through
     * PrescriptionManagementService (PRE-001).
     */
    async createPrescription(user, dto) {
        // Prefer the canonical PrescriptionModule.createPrescription.
        return this.canonicalPrescriptionService.createPrescription(user.user_id, dto);
    }
    async getPrescriptionById(user, prescriptionId) {
        void user;
        return this.pharmacyPrescriptionService.getPrescriptionById(prescriptionId);
    }
    /**
     * Status update. Goes through the state machine (PRE-004).
     * Arbitrary status mutation is rejected.
     */
    async updatePrescriptionStatus(user, prescriptionId, status) {
        if (!status) {
            throw new common_1.BadRequestException('status is required');
        }
        const normalizedStatus = status.toUpperCase();
        return this.canonicalPrescriptionService.transition(user.user_id, prescriptionId, normalizedStatus);
    }
    async approvePrescription(user, prescriptionId) {
        return this.canonicalPrescriptionService.transition(user.user_id, prescriptionId, 'ACCEPTED');
    }
    async rejectPrescription(user, prescriptionId, reason) {
        if (!reason) {
            throw new common_1.BadRequestException('reason is required');
        }
        void reason; // future: store rejection reason
        return this.canonicalPrescriptionService.transition(user.user_id, prescriptionId, 'REJECTED');
    }
    async confirmPrescriptionByPatient(user, prescriptionId) {
        void user;
        return this.statusService.confirmPrescriptionByPatient(prescriptionId);
    }
};
exports.PharmacyPrescriptionController = PharmacyPrescriptionController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_prescription_with_items_dto_1.CreatePrescriptionWithItemsDto]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "createPrescription", null);
__decorate([
    (0, common_1.Get)(':prescription_id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('prescription_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "getPrescriptionById", null);
__decorate([
    (0, common_1.Patch)(':prescription_id/status'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('prescription_id')),
    __param(2, (0, common_1.Body)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "updatePrescriptionStatus", null);
__decorate([
    (0, common_1.Patch)(':prescription_id/approve'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('prescription_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "approvePrescription", null);
__decorate([
    (0, common_1.Patch)(':prescription_id/reject'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('prescription_id')),
    __param(2, (0, common_1.Body)('reason')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "rejectPrescription", null);
__decorate([
    (0, common_1.Patch)(':prescription_id/confirm'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('prescription_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PharmacyPrescriptionController.prototype, "confirmPrescriptionByPatient", null);
exports.PharmacyPrescriptionController = PharmacyPrescriptionController = __decorate([
    (0, swagger_1.ApiTags)('pharmacy-prescription'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('pharmacy/prescription'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PHARMACIST, user_role_enum_1.UserRole.ADMIN),
    __metadata("design:paramtypes", [pharmacyPrescription_service_1.PharmacyPrescriptionService,
        prescriptionStatus_service_1.PrescriptionStatusService,
        prescriptionManagement_service_1.PrescriptionManagementService])
], PharmacyPrescriptionController);
