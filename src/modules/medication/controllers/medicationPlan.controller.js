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
exports.MedicationPlanController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const medicationPlan_service_1 = require("../services/medicationPlan.service");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const patient_context_query_dto_1 = require("../../userProfile/dto/patient-context-query.dto");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const create_medication_plan_dto_1 = require("../dto/create-medication-plan.dto");
const update_medication_plan_dto_1 = require("../dto/update-medication-plan.dto");
let MedicationPlanController = class MedicationPlanController {
    constructor(service, patientAccess) {
        this.service = service;
        this.patientAccess = patientAccess;
    }
    resolvePatientId(actor, context, permission) {
        return this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, permission);
    }
    async list(actor, context) {
        return this.service.listMedicationPlans(await this.resolvePatientId(actor, context, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS));
    }
    async create(actor, context, dto) {
        return this.service.createMedicationPlan(await this.resolvePatientId(actor, context, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS), dto);
    }
    async update(actor, context, planId, dto) {
        return this.service.updateMedicationPlan(await this.resolvePatientId(actor, context, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS), planId, dto);
    }
    async delete(actor, context, planId) {
        return this.service.deleteMedicationPlan(await this.resolvePatientId(actor, context, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS), planId);
    }
};
exports.MedicationPlanController = MedicationPlanController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto]),
    __metadata("design:returntype", Promise)
], MedicationPlanController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto,
        create_medication_plan_dto_1.CreateMedicationPlanDto]),
    __metadata("design:returntype", Promise)
], MedicationPlanController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)(':planId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('planId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String, update_medication_plan_dto_1.UpdateMedicationPlanDto]),
    __metadata("design:returntype", Promise)
], MedicationPlanController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':planId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('planId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String]),
    __metadata("design:returntype", Promise)
], MedicationPlanController.prototype, "delete", null);
exports.MedicationPlanController = MedicationPlanController = __decorate([
    (0, swagger_1.ApiTags)('medication'),
    (0, common_1.Controller)('medication/my/plans'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [medicationPlan_service_1.MedicationPlanService,
        patientAccess_service_1.PatientAccessService])
], MedicationPlanController);
