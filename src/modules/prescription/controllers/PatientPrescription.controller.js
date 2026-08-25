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
exports.PatientPrescriptionController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const patientPrescription_service_1 = require("../services/patientPrescription.service");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const jwt_auth_guard_1 = require("../../auth/guards/jwt-auth.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let PatientPrescriptionController = class PatientPrescriptionController {
    constructor(patientPrescriptionService, patientAccess) {
        this.patientPrescriptionService = patientPrescriptionService;
        this.patientAccess = patientAccess;
    }
    async getMyPrescriptions(actor) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
        return this.patientPrescriptionService.getMyPatientPrescriptions(patientId);
    }
    async getPatientPrescription(actor, id) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
        return this.patientPrescriptionService.getPrescriptionForPatientOrFail(id, patientId);
    }
    async acceptPrescription(actor, id) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
        return this.patientPrescriptionService.acceptPrescriptionByPatient(id, patientId);
    }
};
exports.PatientPrescriptionController = PatientPrescriptionController;
__decorate([
    (0, common_1.Get)('my'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], PatientPrescriptionController.prototype, "getMyPrescriptions", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PatientPrescriptionController.prototype, "getPatientPrescription", null);
__decorate([
    (0, common_1.Post)(':id/accept'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PatientPrescriptionController.prototype, "acceptPrescription", null);
exports.PatientPrescriptionController = PatientPrescriptionController = __decorate([
    (0, swagger_1.ApiTags)('prescription'),
    (0, common_1.Controller)('patient/prescriptions'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient'),
    __metadata("design:paramtypes", [patientPrescription_service_1.PatientPrescriptionService,
        patientAccess_service_1.PatientAccessService])
], PatientPrescriptionController);
