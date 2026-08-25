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
exports.CreateMeasurementPlanDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const measurement_frequency_type_enum_1 = require("../enums/measurement-frequency-type.enum");
class CreateMeasurementPlanDto {
}
exports.CreateMeasurementPlanDto = CreateMeasurementPlanDto;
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
], CreateMeasurementPlanDto.prototype, "patient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Legacy MeasurementRecipient ID (deprecated)',
        required: false,
        format: 'uuid',
        deprecated: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMeasurementPlanDto.prototype, "recipient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Measurement definition to track',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMeasurementPlanDto.prototype, "measurement_definition_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency type for the plan',
        enum: measurement_frequency_type_enum_1.MeasurementFrequencyType,
        example: measurement_frequency_type_enum_1.MeasurementFrequencyType.DAILY,
    }),
    (0, class_validator_1.IsEnum)(measurement_frequency_type_enum_1.MeasurementFrequencyType),
    __metadata("design:type", String)
], CreateMeasurementPlanDto.prototype, "frequency_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'For INTERVAL frequency: how often (days)',
        example: 2,
        required: false,
        minimum: 1,
        maximum: 365,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(365),
    __metadata("design:type", Number)
], CreateMeasurementPlanDto.prototype, "every_x_days", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'For WEEKLY frequency: days of the week (0=Sun, 6=Sat)',
        example: [1, 3, 5],
        required: false,
        type: [Number],
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], CreateMeasurementPlanDto.prototype, "week_days", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Times of day in HH:mm format (24-hour)',
        example: ['08:00', '20:00'],
        required: false,
        type: [String],
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsString)({ each: true }),
    __metadata("design:type", Array)
], CreateMeasurementPlanDto.prototype, "times_of_day", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Selected unit code (e.g. "mmHg", "kg")',
        example: 'mmHg',
    }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateMeasurementPlanDto.prototype, "selected_unit_code", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Target configuration (e.g. {min: 60, max: 80} for systolic BP)',
        required: false,
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CreateMeasurementPlanDto.prototype, "target_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Whether to create a Reminder for this plan',
        example: true,
        required: false,
        default: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateMeasurementPlanDto.prototype, "reminder_enabled", void 0);
