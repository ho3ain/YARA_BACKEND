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
exports.PharmacistRefillController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const refillManagement_service_1 = require("../services/refillManagement.service");
const refillDetection_service_1 = require("../services/refillDetection.service");
const detect_refill_dto_1 = require("../dto/detect-refill.dto");
const manage_refill_dto_1 = require("../dto/manage-refill.dto");
const jwt_auth_guard_1 = require("../../auth/guards/jwt-auth.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let PharmacistRefillController = class PharmacistRefillController {
    constructor(refillService, detectionService) {
        this.refillService = refillService;
        this.detectionService = detectionService;
    }
    detectRefills(dto) {
        return this.detectionService.detectRefillNeeds(dto);
    }
    getRefills(actor, status) {
        return this.refillService.getPharmacistRefillRequests(actor.user_id, status);
    }
    approveRefill(actor, id, dto) {
        return this.refillService.approveRefill(actor.user_id, id, dto.note);
    }
    rejectRefill(actor, id, dto) {
        return this.refillService.rejectRefill(actor.user_id, id, dto.note);
    }
    fulfillRefill(actor, id, dto) {
        return this.refillService.fulfillRefill(actor.user_id, id, dto.note);
    }
};
exports.PharmacistRefillController = PharmacistRefillController;
__decorate([
    (0, common_1.Post)('detect'),
    __param(0, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [detect_refill_dto_1.DetectRefillDto]),
    __metadata("design:returntype", void 0)
], PharmacistRefillController.prototype, "detectRefills", null);
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PharmacistRefillController.prototype, "getRefills", null);
__decorate([
    (0, common_1.Post)(':id/approve'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manage_refill_dto_1.ManageRefillDto]),
    __metadata("design:returntype", void 0)
], PharmacistRefillController.prototype, "approveRefill", null);
__decorate([
    (0, common_1.Post)(':id/reject'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manage_refill_dto_1.ManageRefillDto]),
    __metadata("design:returntype", void 0)
], PharmacistRefillController.prototype, "rejectRefill", null);
__decorate([
    (0, common_1.Post)(':id/fulfill'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)(new common_1.ValidationPipe({ whitelist: true, transform: true }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manage_refill_dto_1.ManageRefillDto]),
    __metadata("design:returntype", void 0)
], PharmacistRefillController.prototype, "fulfillRefill", null);
exports.PharmacistRefillController = PharmacistRefillController = __decorate([
    (0, swagger_1.ApiTags)('prescription'),
    (0, common_1.Controller)('pharmacist/refills'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __metadata("design:paramtypes", [refillManagement_service_1.RefillManagementService,
        refillDetection_service_1.RefillDetectionService])
], PharmacistRefillController);
