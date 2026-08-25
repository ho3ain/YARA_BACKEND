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
exports.LogActivityDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const activity_log_status_enum_1 = require("../enums/activity-log-status.enum");
class LogActivityDto {
}
exports.LogActivityDto = LogActivityDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'ActivityPlan ID this log belongs to',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], LogActivityDto.prototype, "activity_plan_id", void 0);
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
], LogActivityDto.prototype, "patient_id", void 0);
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
], LogActivityDto.prototype, "profile_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Optional ReminderOccurrence reference (for adherence)',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], LogActivityDto.prototype, "reminder_occurrence_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Logged value (e.g. minutes walked, reps done)',
        example: 30,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsNumber)(),
    __metadata("design:type", Number)
], LogActivityDto.prototype, "value", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Unit of the value (e.g. "minutes", "reps", "km")',
        example: 'minutes',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], LogActivityDto.prototype, "unit", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Status of the log entry',
        enum: activity_log_status_enum_1.ActivityLogStatus,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(activity_log_status_enum_1.ActivityLogStatus),
    __metadata("design:type", String)
], LogActivityDto.prototype, "status", void 0);
