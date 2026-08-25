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
exports.CreateRefillRequestDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
class CreateRefillRequestDto {
}
exports.CreateRefillRequestDto = CreateRefillRequestDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'The PatientMedication to request a refill for',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateRefillRequestDto.prototype, "patient_medication_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional pharmacy to route the refill to. If omitted, no specific pharmacy.',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
        nullable: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateRefillRequestDto.prototype, "pharmacy_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional note for the pharmacist',
        example: 'Please refill before Friday',
        required: false,
        maxLength: 1000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", String)
], CreateRefillRequestDto.prototype, "note", void 0);
