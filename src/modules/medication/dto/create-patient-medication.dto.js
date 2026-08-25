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
exports.CreatePatientMedicationDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
class CreatePatientMedicationDto {
    constructor() {
        this.is_active = true;
        this.condition_state = 'CATALOG';
    }
}
exports.CreatePatientMedicationDto = CreatePatientMedicationDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The Medication (catalog) to link to this patient',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
        required: false,
    }),
    (0, class_validator_1.ValidateIf)(o => !o.custom_name),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreatePatientMedicationDto.prototype, "medication_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Custom name for this patient-specific medication (overrides catalog name)',
        example: 'My morning pill',
        required: false,
    }),
    (0, class_validator_1.ValidateIf)(o => !o.medication_id),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreatePatientMedicationDto.prototype, "custom_name", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Whether this PatientMedication is active',
        example: true,
        required: false,
        default: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreatePatientMedicationDto.prototype, "is_active", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The state of the condition (CATALOG, PREFER_NOT_TO_SAY, OTHER)',
        example: 'CATALOG',
        required: false,
        enum: ['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER'],
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['CATALOG', 'PREFER_NOT_TO_SAY', 'OTHER']),
    __metadata("design:type", String)
], CreatePatientMedicationDto.prototype, "condition_state", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Condition ID if state is CATALOG',
        required: false,
    }),
    (0, class_validator_1.ValidateIf)(o => o.condition_state === 'CATALOG'),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreatePatientMedicationDto.prototype, "condition_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Custom condition description if state is OTHER',
        required: false,
    }),
    (0, class_validator_1.ValidateIf)(o => o.condition_state === 'OTHER'),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreatePatientMedicationDto.prototype, "condition_custom", void 0);
