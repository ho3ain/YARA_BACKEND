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
exports.PatientMedicationController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const patientMedication_service_1 = require("../services/patientMedication.service");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const patient_context_query_dto_1 = require("../../userProfile/dto/patient-context-query.dto");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const create_patient_medication_dto_1 = require("../dto/create-patient-medication.dto");
const update_patient_medication_dto_1 = require("../dto/update-patient-medication.dto");
const patient_medication_list_query_dto_1 = require("../dto/patient-medication-list-query.dto");
let PatientMedicationController = class PatientMedicationController {
    constructor(service, patientAccess) {
        this.service = service;
        this.patientAccess = patientAccess;
    }
    async list(actor, query) {
        const { patient_id, ...filters } = query;
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS);
        return this.service.listPatientMedications(patientId, filters);
    }
    async create(actor, context, dto) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS);
        return this.service.addPatientMedication(patientId, dto);
    }
    async get(actor, context, id) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS);
        return this.service.getPatientMedicationOrFail(patientId, id);
    }
    async getAdherence(actor, context, id) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS);
        return this.service.getMedicationAdherence(patientId, id);
    }
    async update(actor, context, id, dto) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS);
        return this.service.updatePatientMedication(patientId, id, dto);
    }
    async delete(actor, context, id) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS);
        return this.service.deletePatientMedication(patientId, id);
    }
};
exports.PatientMedicationController = PatientMedicationController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_medication_list_query_dto_1.PatientMedicationListQueryDto]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto,
        create_patient_medication_dto_1.CreatePatientMedicationDto]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(':patientMedicationId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "get", null);
__decorate([
    (0, common_1.Get)(':patientMedicationId/adherence'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "getAdherence", null);
__decorate([
    (0, common_1.Patch)(':patientMedicationId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String, update_patient_medication_dto_1.UpdatePatientMedicationDto]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':patientMedicationId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto, String]),
    __metadata("design:returntype", Promise)
], PatientMedicationController.prototype, "delete", null);
exports.PatientMedicationController = PatientMedicationController = __decorate([
    (0, swagger_1.ApiTags)('medication'),
    (0, common_1.Controller)('medication/my'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [patientMedication_service_1.PatientMedicationService,
        patientAccess_service_1.PatientAccessService])
], PatientMedicationController);
