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
exports.ActivityLogController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const logActivity_dto_1 = require("../dto/logActivity.dto");
const activityLog_service_1 = require("../services/activityLog.service");
let ActivityLogController = class ActivityLogController {
    constructor(logs, access) {
        this.logs = logs;
        this.access = access;
    }
    async log(actor, dto) {
        const patient = await this.access.resolvePatientForActor(actor, dto.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_ACTIVITIES);
        return this.logs.logActivity(actor, patient, dto);
    }
};
exports.ActivityLogController = ActivityLogController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, logActivity_dto_1.LogActivityDto]),
    __metadata("design:returntype", Promise)
], ActivityLogController.prototype, "log", null);
exports.ActivityLogController = ActivityLogController = __decorate([
    (0, swagger_1.ApiTags)('activity'),
    (0, common_1.Controller)('activities/logs'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient', 'caregiver'),
    __metadata("design:paramtypes", [activityLog_service_1.ActivityLogService,
        patientAccess_service_1.PatientAccessService])
], ActivityLogController);
