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
exports.CreateMedicationPlanDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const medication_plan_schedule_contract_1 = require("../contracts/medication-plan-schedule.contract");
function transformPlanType({ value }) {
    const input = value;
    return (0, medication_plan_schedule_contract_1.normalizeMedicationPlanType)(input) ?? input;
}
function transformIntervalUnit({ value }) {
    const input = value;
    return (0, medication_plan_schedule_contract_1.normalizeMedicationIntervalUnit)(input) ?? input;
}
class CreateMedicationPlanDto {
}
exports.CreateMedicationPlanDto = CreateMedicationPlanDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The PatientMedication this plan belongs to',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "patient_medication_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Plan start date (ISO-8601 date string)',
        example: '2026-01-15',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "start_date", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Plan end date (ISO-8601 date string)',
        example: '2026-07-15',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "end_date", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Type of medication plan schedule',
        enum: medication_plan_schedule_contract_1.MedicationPlanType,
        example: medication_plan_schedule_contract_1.MedicationPlanType.DAILY,
    }),
    (0, class_transformer_1.Transform)(transformPlanType),
    (0, class_validator_1.IsEnum)(medication_plan_schedule_contract_1.MedicationPlanType),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "plan_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency count (e.g. 3 for "3 times per day", or 4 for "every 4 hours")',
        example: 3,
        required: false,
        minimum: 1,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], CreateMedicationPlanDto.prototype, "frequency_count", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency unit',
        enum: medication_plan_schedule_contract_1.MedicationIntervalUnit,
        example: medication_plan_schedule_contract_1.MedicationIntervalUnit.DAY,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(transformIntervalUnit),
    (0, class_validator_1.IsEnum)(medication_plan_schedule_contract_1.MedicationIntervalUnit),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "frequency_unit", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Specific days of the week (for WEEKLY_DAYS plan type)',
        example: ['MON', 'WED', 'FRI'],
        required: false,
        type: [String],
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsString)({ each: true }),
    __metadata("design:type", Array)
], CreateMedicationPlanDto.prototype, "specific_days", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Time of day in HH:mm format (24-hour)',
        example: ['08:00', '14:00', '20:00'],
        required: false,
        type: [String],
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsString)({ each: true }),
    __metadata("design:type", Array)
], CreateMedicationPlanDto.prototype, "time_of_day", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Cycle on days (for CYCLIC plan type)',
        example: 21,
        required: false,
        minimum: 1,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], CreateMedicationPlanDto.prototype, "cycle_on_days", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Cycle off days (for CYCLIC plan type)',
        example: 7,
        required: false,
        minimum: 1,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], CreateMedicationPlanDto.prototype, "cycle_off_days", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Condition for taking medication (e.g. "when blood sugar > 180")',
        example: 'when blood sugar > 180',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "condition", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Quantity per dose (e.g. "1 tablet", "5ml")',
        example: '1 tablet',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateMedicationPlanDto.prototype, "quantity_per_dose", void 0);
