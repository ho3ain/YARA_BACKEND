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
exports.MedicationCatalogController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const medicationCatalog_service_1 = require("../services/medicationCatalog.service");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const list_medications_query_dto_1 = require("../dto/list-medications-query.dto");
const create_medication_dto_1 = require("../dto/create-medication.dto");
const update_medication_dto_1 = require("../dto/update-medication.dto");
let MedicationCatalogController = class MedicationCatalogController {
    constructor(catalogService) {
        this.catalogService = catalogService;
    }
    listMedications(query) {
        return this.catalogService.listMedications(query);
    }
    getMedication(medicationId) {
        return this.catalogService.getMedicationById(medicationId);
    }
    createMedication(dto) {
        return this.catalogService.createMedication(dto);
    }
    updateMedication(medicationId, dto) {
        return this.catalogService.updateMedication(medicationId, dto);
    }
    deleteMedication(medicationId) {
        return this.catalogService.deleteMedication(medicationId);
    }
};
exports.MedicationCatalogController = MedicationCatalogController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [list_medications_query_dto_1.ListMedicationsQueryDto]),
    __metadata("design:returntype", void 0)
], MedicationCatalogController.prototype, "listMedications", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(':medicationId'),
    (0, roles_decorator_1.Roles)('patient', 'caregiver', 'pharmacist'),
    __param(0, (0, common_1.Param)('medicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MedicationCatalogController.prototype, "getMedication", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_medication_dto_1.CreateMedicationDto]),
    __metadata("design:returntype", void 0)
], MedicationCatalogController.prototype, "createMedication", null);
__decorate([
    (0, common_1.Patch)(':medicationId'),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __param(0, (0, common_1.Param)('medicationId', common_1.ParseUUIDPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, update_medication_dto_1.UpdateMedicationDto]),
    __metadata("design:returntype", void 0)
], MedicationCatalogController.prototype, "updateMedication", null);
__decorate([
    (0, common_1.Delete)(':medicationId'),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __param(0, (0, common_1.Param)('medicationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MedicationCatalogController.prototype, "deleteMedication", null);
exports.MedicationCatalogController = MedicationCatalogController = __decorate([
    (0, swagger_1.ApiTags)('medication'),
    (0, common_1.Controller)('medication/catalog'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [medicationCatalog_service_1.MedicationCatalogService])
], MedicationCatalogController);
