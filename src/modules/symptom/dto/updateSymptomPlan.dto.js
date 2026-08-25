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
exports.UpdateSymptomPlanDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
class UpdateSymptomPlanDto {
}
exports.UpdateSymptomPlanDto = UpdateSymptomPlanDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'New frequency type',
        enum: symptomPlan_entity_1.SymptomFrequencyType,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(symptomPlan_entity_1.SymptomFrequencyType),
    __metadata("design:type", String)
], UpdateSymptomPlanDto.prototype, "frequency_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'New frequency configuration',
        required: false,
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], UpdateSymptomPlanDto.prototype, "frequency_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'New default baseline (0-10)',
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
], UpdateSymptomPlanDto.prototype, "default_baseline", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Whether the plan is active',
        example: false,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateSymptomPlanDto.prototype, "active", void 0);
