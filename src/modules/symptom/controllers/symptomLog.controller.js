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
exports.SymptomLogController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const symptomLog_service_1 = require("../services/symptomLog.service");
const symptomPlan_service_1 = require("../services/symptomPlan.service");
const createSymptomLog_dto_1 = require("../dto/createSymptomLog.dto");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const common_2 = require("@nestjs/common");
let SymptomLogController = class SymptomLogController {
    constructor(logService, planService, patientAccess) {
        this.logService = logService;
        this.planService = planService;
        this.patientAccess = patientAccess;
    }
    async createLog(actor, dto) {
        const plan = await this.planService.findById(dto.plan_id);
        if (!plan)
            throw new common_2.NotFoundException('Symptom plan not found');
        const patient = await this.patientAccess.resolvePatientForActor(actor, plan.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_SYMPTOMS);
        return this.logService.createLog(actor, patient, dto);
    }
    async getRecent(actor, limit = '10', patientId) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, patientId, caregiver_permission_enum_1.CaregiverPermission.VIEW_SYMPTOMS);
        const parsedLimit = Number(limit);
        return this.logService.getRecentLogs(patient.patient_id, Number.isFinite(parsedLimit) ? parsedLimit : 10);
    }
    async getById(actor, id) {
        const log = await this.logService.findById(id);
        if (!log)
            throw new common_2.NotFoundException('Symptom log not found');
        await this.patientAccess.resolvePatientForActor(actor, log.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_SYMPTOMS);
        return log;
    }
};
exports.SymptomLogController = SymptomLogController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, createSymptomLog_dto_1.CreateSymptomLogDto]),
    __metadata("design:returntype", Promise)
], SymptomLogController.prototype, "createLog", null);
__decorate([
    (0, common_1.Get)('recent'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)('limit')),
    __param(2, (0, common_1.Query)('patient_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, String]),
    __metadata("design:returntype", Promise)
], SymptomLogController.prototype, "getRecent", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.CAREGIVER, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SymptomLogController.prototype, "getById", null);
exports.SymptomLogController = SymptomLogController = __decorate([
    (0, swagger_1.ApiTags)('symptom-logs'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('symptom-logs'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [symptomLog_service_1.SymptomLogService,
        symptomPlan_service_1.SymptomPlanService,
        patientAccess_service_1.PatientAccessService])
], SymptomLogController);
