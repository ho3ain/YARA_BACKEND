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
exports.PharmacyMedicationController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
let PharmacyMedicationController = class PharmacyMedicationController {
    /**
     * Stub: pharmacy dashboard stats — temporarily disabled after refactor.
     * Returns 501 Not Implemented so callers receive a clear signal
     * instead of a misleading 200 with a placeholder body.
     * Tracked for V1.1 / out-of-scope.
     */
    getDashboardStats() {
        throw new common_1.NotImplementedException('Pharmacy dashboard stats is not implemented in this release.');
    }
    /**
     * Stub: pharmacy analytics — temporarily disabled after refactor.
     * Returns 501 Not Implemented. Tracked for V1.1.
     */
    getPharmacyAnalytics() {
        throw new common_1.NotImplementedException('Pharmacy analytics is not implemented in this release.');
    }
    /**
     * Stub: pharmacy stock update — temporarily disabled after refactor.
     * Returns 501 Not Implemented. The canonical inventory mutation
     * remains in the pharmacy module's own controller.
     * Tracked for V1.1.
     */
    updateStock(id) {
        throw new common_1.NotImplementedException('Pharmacy stock update via medication controller is not implemented in this release. Use the pharmacy module endpoint instead.');
    }
};
exports.PharmacyMedicationController = PharmacyMedicationController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('stats'),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PharmacyMedicationController.prototype, "getDashboardStats", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('pharmacy/analytics'),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PharmacyMedicationController.prototype, "getPharmacyAnalytics", null);
__decorate([
    (0, common_1.Patch)('pharmacy/inventory/:id'),
    (0, common_1.HttpCode)(common_1.HttpStatus.NOT_IMPLEMENTED),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __param(0, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PharmacyMedicationController.prototype, "updateStock", null);
exports.PharmacyMedicationController = PharmacyMedicationController = __decorate([
    (0, swagger_1.ApiTags)('medication'),
    (0, common_1.Controller)('medication'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard)
], PharmacyMedicationController);
