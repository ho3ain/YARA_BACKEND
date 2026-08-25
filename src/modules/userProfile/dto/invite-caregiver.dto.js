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
exports.InviteCaregiverDto = void 0;
const class_transformer_1 = require("class-transformer");
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
class InviteCaregiverDto {
}
exports.InviteCaregiverDto = InviteCaregiverDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        example: 'caregiver@example.com',
        description: 'Email of the caregiver to invite',
    }),
    (0, class_validator_1.IsEmail)(),
    __metadata("design:type", String)
], InviteCaregiverDto.prototype, "email", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        example: [
            caregiver_permission_enum_1.CaregiverPermission.VIEW_MEDICATIONS,
            caregiver_permission_enum_1.CaregiverPermission.MANAGE_REMINDERS,
        ],
        enum: caregiver_permission_enum_1.CaregiverPermission,
        isArray: true,
        description: 'Permissions granted to the caregiver',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => (0, caregiver_permission_enum_1.normalizeCaregiverPermissionInput)(value)),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsEnum)(caregiver_permission_enum_1.CaregiverPermission, { each: true }),
    __metadata("design:type", Array)
], InviteCaregiverDto.prototype, "permissions", void 0);
