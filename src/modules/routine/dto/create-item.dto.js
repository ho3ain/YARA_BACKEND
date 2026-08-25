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
exports.CreateItemDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const routine_item_type_enum_1 = require("../enums/routine-item-type.enum");
const schedule_type_enum_1 = require("../enums/schedule-type.enum");
class CreateItemDto {
}
exports.CreateItemDto = CreateItemDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Type of routine item',
        enum: routine_item_type_enum_1.RoutineItemType,
        example: routine_item_type_enum_1.RoutineItemType.MEDICATION,
    }),
    (0, class_validator_1.IsEnum)(routine_item_type_enum_1.RoutineItemType),
    __metadata("design:type", String)
], CreateItemDto.prototype, "item_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Reference ID to the related entity (e.g. PatientMedication id, Activity id). Required for some item types.',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateItemDto.prototype, "reference_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'How the schedule is defined',
        enum: schedule_type_enum_1.ScheduleType,
        example: schedule_type_enum_1.ScheduleType.FIXED_TIME,
    }),
    (0, class_validator_1.IsEnum)(schedule_type_enum_1.ScheduleType),
    __metadata("design:type", String)
], CreateItemDto.prototype, "schedule_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Schedule configuration object. Structure depends on schedule_type (e.g. { hour: 8, minute: 0 } for FIXED_TIME, { every_hours: 4 } for INTERVAL).',
        example: { hour: 8, minute: 0 },
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CreateItemDto.prototype, "schedule_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Duration of the item in minutes (used for INTERVAL/RELATIVE)',
        example: 15,
        required: false,
        minimum: 1,
        maximum: 1440,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(1440),
    __metadata("design:type", Number)
], CreateItemDto.prototype, "duration_minutes", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional instructions for the patient',
        example: 'Take with food',
        required: false,
        maxLength: 1000,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1000),
    __metadata("design:type", String)
], CreateItemDto.prototype, "instructions", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Order index within the block (unique per block). Optional; auto-assigned if omitted.',
        example: 0,
        required: false,
        minimum: 0,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], CreateItemDto.prototype, "order_index", void 0);
