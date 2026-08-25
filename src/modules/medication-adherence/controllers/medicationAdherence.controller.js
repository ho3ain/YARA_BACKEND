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
exports.MedicationAdherenceController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const adherence_query_dto_1 = require("../dto/adherence-query.dto");
const medicationAdherenceAccess_service_1 = require("../services/medicationAdherenceAccess.service");
const medicationAdherenceAnalytics_service_1 = require("../services/medicationAdherenceAnalytics.service");
const medicationAdherenceQuery_service_1 = require("../services/medicationAdherenceQuery.service");
let MedicationAdherenceController = class MedicationAdherenceController {
    constructor(analyticsService, queryService, accessService) {
        this.analyticsService = analyticsService;
        this.queryService = queryService;
        this.accessService = accessService;
    }
    async getSummary(actor, patientMedicationId) {
        await this.accessService.ensureReadAccess(actor, patientMedicationId);
        return this.analyticsService.getAdherenceSummary(patientMedicationId);
    }
    async getTimeline(actor, patientMedicationId, query) {
        await this.accessService.ensureReadAccess(actor, patientMedicationId);
        return this.queryService.getPatientAdherence(patientMedicationId, query);
    }
    async getWeeklyReport(actor, patientMedicationId) {
        await this.accessService.ensureReadAccess(actor, patientMedicationId);
        return this.analyticsService.getWeeklyReport(patientMedicationId);
    }
    async getMonthlyReport(actor, patientMedicationId) {
        await this.accessService.ensureReadAccess(actor, patientMedicationId);
        return this.analyticsService.getMonthlyReport(patientMedicationId);
    }
    async getStatusCounts(actor, patientMedicationId, query) {
        await this.accessService.ensureReadAccess(actor, patientMedicationId);
        return this.queryService.getStatusCounts(patientMedicationId, query.from ? new Date(query.from) : undefined, query.to ? new Date(query.to) : undefined);
    }
};
exports.MedicationAdherenceController = MedicationAdherenceController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(':patientMedicationId/summary'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], MedicationAdherenceController.prototype, "getSummary", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(':patientMedicationId/timeline'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, adherence_query_dto_1.AdherenceQueryDto]),
    __metadata("design:returntype", Promise)
], MedicationAdherenceController.prototype, "getTimeline", null);
__decorate([
    (0, common_1.Get)(':patientMedicationId/weekly-report'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], MedicationAdherenceController.prototype, "getWeeklyReport", null);
__decorate([
    (0, common_1.Get)(':patientMedicationId/monthly-report'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], MedicationAdherenceController.prototype, "getMonthlyReport", null);
__decorate([
    (0, common_1.Get)(':patientMedicationId/status-counts'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('patientMedicationId', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, adherence_query_dto_1.AdherenceQueryDto]),
    __metadata("design:returntype", Promise)
], MedicationAdherenceController.prototype, "getStatusCounts", null);
exports.MedicationAdherenceController = MedicationAdherenceController = __decorate([
    (0, swagger_1.ApiTags)('medication-adherence'),
    (0, common_1.Controller)('medication-adherence'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __metadata("design:paramtypes", [medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService,
        medicationAdherenceQuery_service_1.MedicationAdherenceQueryService,
        medicationAdherenceAccess_service_1.MedicationAdherenceAccessService])
], MedicationAdherenceController);
