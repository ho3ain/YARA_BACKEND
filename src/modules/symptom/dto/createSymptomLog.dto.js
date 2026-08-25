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
exports.CreateSymptomLogDto = exports.SymptomLogItemInput = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
class SymptomLogItemInput {
}
exports.SymptomLogItemInput = SymptomLogItemInput;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Symptom definition ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], SymptomLogItemInput.prototype, "symptom_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Severity on a 0-10 scale (canonical per SYM-003)',
        example: 5,
        minimum: 0,
        maximum: 10,
    }),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(10),
    __metadata("design:type", Number)
], SymptomLogItemInput.prototype, "severity", void 0);
class CreateSymptomLogDto {
}
exports.CreateSymptomLogDto = CreateSymptomLogDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'SymptomPlan ID this log belongs to',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateSymptomLogDto.prototype, "plan_id", void 0);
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
], CreateSymptomLogDto.prototype, "profile_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Mood score on a 0-10 scale',
        example: 7,
        required: false,
        minimum: 0,
        maximum: 10,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(10),
    __metadata("design:type", Number)
], CreateSymptomLogDto.prototype, "mood_score", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional free-text note about the log',
        example: 'Felt better after rest',
        required: false,
        maxLength: 2000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(2000),
    __metadata("design:type", String)
], CreateSymptomLogDto.prototype, "note", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'List of symptoms and their severities',
        type: [SymptomLogItemInput],
        minItems: 1,
    }),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => SymptomLogItemInput),
    __metadata("design:type", Array)
], CreateSymptomLogDto.prototype, "items", void 0);
