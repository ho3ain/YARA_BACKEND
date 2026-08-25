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
exports.CreatePrescriptionDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const prescription_item_dto_1 = require("./prescription-item.dto");
/**
 * CreatePrescriptionDto (PRE-002, PRE-003, PRE-005).
 *
 * Required fields (per PARSA/Playbook):
 *   - patient_id
 *   - prescription_date (ISO date)
 *   - items: each with medication_id, quantity, dosage
 *
 * Optional:
 *   - doctor_name, doctor_license, notes
 *   - idempotency_key (PRE-005)
 */
class CreatePrescriptionDto {
}
exports.CreatePrescriptionDto = CreatePrescriptionDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Canonical Patient Subject (UUID)',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "patient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Prescription date (ISO-8601 date string)',
        example: '2026-01-15',
        format: 'date',
    }),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "prescription_date", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Doctor name',
        example: 'Dr. Smith',
        required: false,
        maxLength: 200,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "doctor_name", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Doctor license number',
        example: 'MD-12345',
        required: false,
        maxLength: 100,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "doctor_license", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Additional notes for the pharmacist',
        example: 'Take with food',
        required: false,
        maxLength: 2000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "notes", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional idempotency key (alternative to header). If provided, takes precedence over the Idempotency-Key header.',
        example: 'idem-abc-123',
        required: false,
        maxLength: 200,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], CreatePrescriptionDto.prototype, "idempotency_key", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Prescription items (medication + dosage). At least one required.',
        type: [prescription_item_dto_1.PrescriptionItemDto],
        minItems: 1,
    }),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => prescription_item_dto_1.PrescriptionItemDto),
    __metadata("design:type", Array)
], CreatePrescriptionDto.prototype, "items", void 0);
