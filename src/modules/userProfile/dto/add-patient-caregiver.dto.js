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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AddPatientCaregiverDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
class AddPatientCaregiverDto {
}
exports.AddPatientCaregiverDto = AddPatientCaregiverDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Caregiver User ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], AddPatientCaregiverDto.prototype, "caregiver_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Permissions granted to the caregiver',
        enum: caregiver_permission_enum_1.CaregiverPermission,
        isArray: true,
        minItems: 1,
        example: [
            caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS,
            caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS,
        ],
    }),
    (0, class_transformer_1.Transform)(({ value }) => (0, caregiver_permission_enum_1.normalizeCaregiverPermissionInput)(value)),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayNotEmpty)(),
    (0, class_validator_1.IsEnum)(caregiver_permission_enum_1.CaregiverPermission, { each: true }),
    __metadata("design:type", Array)
], AddPatientCaregiverDto.prototype, "permissions", void 0);
