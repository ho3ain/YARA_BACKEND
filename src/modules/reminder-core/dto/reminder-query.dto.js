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
exports.ReminderHistoryQueryDto = exports.ReminderTodayQueryDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
class ReminderTodayQueryDto {
}
exports.ReminderTodayQueryDto = ReminderTodayQueryDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Filter by patient ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        required: false,
        format: 'uuid',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], ReminderTodayQueryDto.prototype, "patient_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Reference date (ISO-8601 date). Defaults to server today.',
        example: '2026-01-15',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], ReminderTodayQueryDto.prototype, "date", void 0);
class ReminderHistoryQueryDto extends ReminderTodayQueryDto {
}
exports.ReminderHistoryQueryDto = ReminderHistoryQueryDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Start date (ISO-8601 date)',
        example: '2026-01-01',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], ReminderHistoryQueryDto.prototype, "from", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'End date (ISO-8601 date)',
        example: '2026-12-31',
        required: false,
        format: 'date',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", String)
], ReminderHistoryQueryDto.prototype, "to", void 0);
