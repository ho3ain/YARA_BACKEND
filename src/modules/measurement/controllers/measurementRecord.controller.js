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
exports.MeasurementRecordController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const patient_context_query_dto_1 = require("../../userProfile/dto/patient-context-query.dto");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const create_record_dto_1 = require("../dto/create-record.dto");
const MeasurementRecord_service_1 = require("../services/MeasurementRecord.service");
let MeasurementRecordController = class MeasurementRecordController {
    constructor(service, patientAccess) {
        this.service = service;
        this.patientAccess = patientAccess;
    }
    async create(actor, dto) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, dto.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEASUREMENTS);
        return this.service.create(actor.user_id, patient, dto);
    }
    async list(actor, query) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, query.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEASUREMENTS);
        return this.service.list(patient.patient_id);
    }
    async get(actor, id, query) {
        const patient = await this.patientAccess.resolvePatientForActor(actor, query.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEASUREMENTS);
        return this.service.getForPatient(patient.patient_id, id);
    }
};
exports.MeasurementRecordController = MeasurementRecordController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_record_dto_1.CreateMeasurementRecordDto]),
    __metadata("design:returntype", Promise)
], MeasurementRecordController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto]),
    __metadata("design:returntype", Promise)
], MeasurementRecordController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, patient_context_query_dto_1.PatientContextQueryDto]),
    __metadata("design:returntype", Promise)
], MeasurementRecordController.prototype, "get", null);
exports.MeasurementRecordController = MeasurementRecordController = __decorate([
    (0, swagger_1.ApiTags)('measurement'),
    (0, common_1.Controller)('measurement/records'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient', 'caregiver'),
    __metadata("design:paramtypes", [MeasurementRecord_service_1.MeasurementRecordService,
        patientAccess_service_1.PatientAccessService])
], MeasurementRecordController);
