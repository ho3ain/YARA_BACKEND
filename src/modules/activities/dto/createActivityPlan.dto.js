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
exports.CreateActivityPlanDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const activity_frequency_type_enum_1 = require("../enums/activity-frequency-type.enum");
class CreateActivityPlanDto {
}
exports.CreateActivityPlanDto = CreateActivityPlanDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Patient ID (canonical). If omitted, resolved from actor (self).',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "patient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Legacy profile_id (deprecated)',
        required: false,
        format: 'uuid',
        deprecated: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "profile_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional activity template ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "template_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Custom name (overrides template name)',
        example: 'My morning walk',
        required: false,
        maxLength: 255,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "custom_name", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency type for the activity plan',
        enum: activity_frequency_type_enum_1.ActivityFrequencyType,
        example: activity_frequency_type_enum_1.ActivityFrequencyType.DAILY,
    }),
    (0, class_validator_1.IsEnum)(activity_frequency_type_enum_1.ActivityFrequencyType),
    __metadata("design:type", String)
], CreateActivityPlanDto.prototype, "frequency_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency configuration (structure depends on frequency_type)',
        required: false,
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CreateActivityPlanDto.prototype, "frequency_config", void 0);
