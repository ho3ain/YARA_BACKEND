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
exports.SymptomController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const symptomPlan_service_1 = require("../services/symptomPlan.service");
const symptomCatalog_service_1 = require("../services/symptomCatalog.service");
const createSymptomPlan_dto_1 = require("../dto/createSymptomPlan.dto");
const updateSymptomPlan_dto_1 = require("../dto/updateSymptomPlan.dto");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
let SymptomController = class SymptomController {
    constructor(planService, catalogService, patientAccess) {
        this.planService = planService;
        this.catalogService = catalogService;
        this.patientAccess = patientAccess;
    }
    async getCatalog() {
        return this.catalogService.findAll();
    }
    async search(query) {
        return this.catalogService.search(query);
    }
    async createPlan(actor, dto) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, dto.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_SYMPTOMS);
        return this.planService.createPlan(actor, patient, dto);
    }
    async listMyPlans(actor, patientId) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, patientId, caregiver_permission_enum_1.CaregiverPermission.VIEW_SYMPTOMS);
        return this.planService.findByPatient(patient.patient_id);
    }
    async getPlan(actor, id) {
        const plan = await this.planService.findOne(id);
        await this.patientAccess.resolvePatientForActor(actor, plan.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_SYMPTOMS);
        return plan;
    }
    async updatePlan(actor, id, dto) {
        const existing = await this.planService.findOne(id);
        const patient = await this.patientAccess.resolvePatientForActor(actor, existing.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_SYMPTOMS);
        return this.planService.updatePlan(actor, patient, id, dto);
    }
    async deactivatePlan(actor, id) {
        const existing = await this.planService.findOne(id);
        await this.patientAccess.resolvePatientForActor(actor, existing.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_SYMPTOMS);
        return this.planService.deactivate(actor, id);
    }
};
exports.SymptomController = SymptomController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('catalog'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.CAREGIVER),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "getCatalog", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('catalog/search'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN, user_role_enum_1.UserRole.CAREGIVER),
    __param(0, (0, common_1.Query)('q')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "search", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)('plans'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, createSymptomPlan_dto_1.CreateSymptomPlanDto]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "createPlan", null);
__decorate([
    (0, common_1.Get)('plans'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)('patient_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "listMyPlans", null);
__decorate([
    (0, common_1.Get)('plans/:id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "getPlan", null);
__decorate([
    (0, common_1.Patch)('plans/:id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, updateSymptomPlan_dto_1.UpdateSymptomPlanDto]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "updatePlan", null);
__decorate([
    (0, common_1.Patch)('plans/:id/deactivate'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SymptomController.prototype, "deactivatePlan", null);
exports.SymptomController = SymptomController = __decorate([
    (0, swagger_1.ApiTags)('symptoms'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('symptoms'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [symptomPlan_service_1.SymptomPlanService,
        symptomCatalog_service_1.SymptomCatalogService,
        patientAccess_service_1.PatientAccessService])
], SymptomController);
