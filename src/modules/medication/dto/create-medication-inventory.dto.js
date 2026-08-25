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
exports.CreateMedicationInventoryDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
class CreateMedicationInventoryDto {
}
exports.CreateMedicationInventoryDto = CreateMedicationInventoryDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The PatientMedication for which to create inventory',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMedicationInventoryDto.prototype, "patient_medication_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Initial count of medication units (e.g. pills, ml)',
        example: 30,
        minimum: 1,
    }),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], CreateMedicationInventoryDto.prototype, "initial_count", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Current remaining count. Optional; defaults to initial_count.',
        example: 30,
        required: false,
        minimum: 0,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateMedicationInventoryDto.prototype, "remaining_count", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Threshold below which a refill reminder is triggered. Optional.',
        example: 5,
        required: false,
        minimum: 0,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateMedicationInventoryDto.prototype, "refill_threshold", void 0);
