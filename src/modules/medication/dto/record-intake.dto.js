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
exports.RecordIntakeDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const medicationIntakeStatus_enum_1 = require("../utils/medicationIntakeStatus.enum");
function transformIntakeStatus({ value }) {
    const input = value;
    return (0, medicationIntakeStatus_enum_1.normalizeMedicationIntakeStatus)(input) ?? input;
}
class RecordIntakeDto {
}
exports.RecordIntakeDto = RecordIntakeDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The PatientMedication for which intake is being recorded',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "patient_medication_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional MedicationPlan reference (for adherence tracking)',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "medication_plan_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Scheduled time of the dose (ISO-8601 datetime)',
        example: '2026-01-15T08:00:00Z',
        required: false,
        format: 'date-time',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "scheduled_time", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Actual time the dose was taken (ISO-8601 datetime)',
        example: '2026-01-15T08:15:00Z',
        required: false,
        format: 'date-time',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "taken_at", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Expected time (ISO-8601 datetime). Used for adherence scoring.',
        example: '2026-01-15T08:00:00Z',
        required: false,
        format: 'date-time',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "expected_at", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Intake status',
        enum: medicationIntakeStatus_enum_1.MedicationIntakeStatus,
        example: medicationIntakeStatus_enum_1.MedicationIntakeStatus.TAKEN,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(transformIntakeStatus),
    (0, class_validator_1.IsEnum)(medicationIntakeStatus_enum_1.MedicationIntakeStatus),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "status", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Dose amount taken (e.g. 1, 0.5, 2)',
        example: 1,
        required: false,
        minimum: 0,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], RecordIntakeDto.prototype, "dose_taken", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional note about the intake',
        example: 'Took with breakfast',
        required: false,
        maxLength: 1000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", String)
], RecordIntakeDto.prototype, "note", void 0);
