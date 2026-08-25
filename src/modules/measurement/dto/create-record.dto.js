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
exports.CreateMeasurementRecordDto = exports.RecordComponentDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const measurement_source_enum_1 = require("../enums/measurement-source.enum");
class RecordComponentDto {
}
exports.RecordComponentDto = RecordComponentDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Component key (e.g. "systolic", "diastolic" for blood pressure)',
        example: 'systolic',
    }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RecordComponentDto.prototype, "component_key", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Raw value entered by the user or device',
        example: 120,
    }),
    (0, class_validator_1.IsNumber)(),
    __metadata("design:type", Number)
], RecordComponentDto.prototype, "value", void 0);
class CreateMeasurementRecordDto {
}
exports.CreateMeasurementRecordDto = CreateMeasurementRecordDto;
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
], CreateMeasurementRecordDto.prototype, "patient_id", void 0);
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
], CreateMeasurementRecordDto.prototype, "recipient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Measurement definition this record belongs to',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMeasurementRecordDto.prototype, "measurement_definition_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional measurement plan reference',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateMeasurementRecordDto.prototype, "measurement_plan_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Source of the measurement',
        enum: measurement_source_enum_1.MeasurementSource,
        example: measurement_source_enum_1.MeasurementSource.MANUAL,
    }),
    (0, class_validator_1.IsEnum)(measurement_source_enum_1.MeasurementSource),
    __metadata("design:type", String)
], CreateMeasurementRecordDto.prototype, "source", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Unit code used when entering the value (will be normalized server-side)',
        example: 'mmHg',
    }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateMeasurementRecordDto.prototype, "entered_unit_code", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional note',
        example: 'After exercise',
        required: false,
        maxLength: 1000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", String)
], CreateMeasurementRecordDto.prototype, "note", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Component values (e.g. systolic + diastolic for blood pressure). Each must have a unique component_key.',
        type: [RecordComponentDto],
        minItems: 1,
    }),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayNotEmpty)(),
    (0, class_validator_1.ArrayUnique)((component) => component.component_key),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => RecordComponentDto),
    __metadata("design:type", Array)
], CreateMeasurementRecordDto.prototype, "components", void 0);
