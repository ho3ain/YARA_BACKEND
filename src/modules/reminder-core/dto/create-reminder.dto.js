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
exports.CreateReminderDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const reminder_entity_type_enum_1 = require("../enums/reminder-entity-type.enum");
class CreateReminderDto {
}
exports.CreateReminderDto = CreateReminderDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Canonical Patient Subject (UUID). Optional; resolved from created_by_user_id if self.',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "patient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Actor who created the reminder (UUID)',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "created_by_user_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Legacy owner field (deprecated)',
        required: false,
        format: 'uuid',
        deprecated: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "user_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Type of entity this reminder is attached to',
        enum: reminder_entity_type_enum_1.ReminderEntityType,
        example: reminder_entity_type_enum_1.ReminderEntityType.ROUTINE_ITEM,
    }),
    (0, class_validator_1.IsEnum)(reminder_entity_type_enum_1.ReminderEntityType),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "entity_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'ID of the related entity',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "entity_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Schedule configuration (canonical schedule contract from REM-004)',
        example: { type: 'daily', hour: 8, minute: 0 },
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CreateReminderDto.prototype, "schedule_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional metadata',
        required: false,
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CreateReminderDto.prototype, "metadata", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'IANA timezone identifier',
        example: 'Asia/Tehran',
        required: false,
        maxLength: 50,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(50),
    __metadata("design:type", String)
], CreateReminderDto.prototype, "timezone", void 0);
