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
exports.CreateSymptomPlanDto = exports.SymptomPlanItemInput = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
class SymptomPlanItemInput {
}
exports.SymptomPlanItemInput = SymptomPlanItemInput;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Symptom definition ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], SymptomPlanItemInput.prototype, "symptom_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional baseline severity (0-10)',
        example: 3,
        required: false,
        minimum: 0,
        maximum: 10,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(10),
    __metadata("design:type", Number)
], SymptomPlanItemInput.prototype, "baseline", void 0);
class CreateSymptomPlanDto {
}
exports.CreateSymptomPlanDto = CreateSymptomPlanDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Canonical Patient Subject. If omitted, resolved from actor (self-patient only).',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateSymptomPlanDto.prototype, "patient_id", void 0);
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
], CreateSymptomPlanDto.prototype, "profile_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Frequency type for the plan',
        enum: symptomPlan_entity_1.SymptomFrequencyType,
        example: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
    }),
    (0, class_validator_1.IsEnum)(symptomPlan_entity_1.SymptomFrequencyType),
    __metadata("design:type", String)
], CreateSymptomPlanDto.prototype, "frequency_type", void 0);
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
], CreateSymptomPlanDto.prototype, "frequency_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Default baseline (0-10) for PlanItems that do not override',
        example: 3,
        required: false,
        minimum: 0,
        maximum: 10,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(10),
    __metadata("design:type", Number)
], CreateSymptomPlanDto.prototype, "default_baseline", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Plan start date (ISO-8601 date)',
        example: '2026-01-15',
        format: 'date',
    }),
    (0, class_validator_1.IsISO8601)(),
    __metadata("design:type", String)
], CreateSymptomPlanDto.prototype, "start_date", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Plan end date (ISO-8601 date). Optional.',
        example: '2026-04-15',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateSymptomPlanDto.prototype, "end_date", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Symptoms to track in this plan',
        type: [SymptomPlanItemInput],
        minItems: 1,
    }),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => SymptomPlanItemInput),
    __metadata("design:type", Array)
], CreateSymptomPlanDto.prototype, "symptoms", void 0);
