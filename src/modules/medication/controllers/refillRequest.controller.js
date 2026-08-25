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
exports.RefillRequestController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const refillRequest_service_1 = require("../services/refillRequest.service");
const patientAccess_service_1 = require("../../userProfile/services/patientAccess.service");
const patient_context_query_dto_1 = require("../../userProfile/dto/patient-context-query.dto");
const caregiver_permission_enum_1 = require("../../userProfile/enums/caregiver-permission.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const create_refill_request_dto_1 = require("../dto/create-refill-request.dto");
let RefillRequestController = class RefillRequestController {
    constructor(service, patientAccess) {
        this.service = service;
        this.patientAccess = patientAccess;
    }
    async create(actor, context, dto) {
        const patientId = await this.patientAccess.resolvePatientIdForActor(actor, context.patient_id, caregiver_permission_enum_1.CaregiverPermission.EDIT_MEDICATIONS);
        return this.service.createRefillRequest(patientId, dto);
    }
};
exports.RefillRequestController = RefillRequestController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, patient_context_query_dto_1.PatientContextQueryDto,
        create_refill_request_dto_1.CreateRefillRequestDto]),
    __metadata("design:returntype", Promise)
], RefillRequestController.prototype, "create", null);
exports.RefillRequestController = RefillRequestController = __decorate([
    (0, swagger_1.ApiTags)('medication'),
    (0, common_1.Controller)('medication/my/refill-requests'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [refillRequest_service_1.RefillRequestService,
        patientAccess_service_1.PatientAccessService])
], RefillRequestController);
