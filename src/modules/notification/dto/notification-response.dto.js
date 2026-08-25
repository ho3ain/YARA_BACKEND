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
exports.NotificationResponseDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const notification_status_enum_1 = require("../enums/notification-status.enum");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
class NotificationResponseDto {
}
exports.NotificationResponseDto = NotificationResponseDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Notification ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "notification_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Recipient user ID',
        example: '550e8400-e29b-41d4-a716-446655440000',
        format: 'uuid',
    }),
    (0, class_validator_1.IsUUID)(),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "user_id", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Custom subject (if no template used)',
        example: 'Time to take your medication',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "custom_subject", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Custom body (if no template used)',
        example: 'Please take your morning dose now.',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "custom_body", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Channel used for this notification',
        enum: notification_channel_enum_1.NotificationChannel,
        example: notification_channel_enum_1.NotificationChannel.PUSH,
    }),
    (0, class_validator_1.IsEnum)(notification_channel_enum_1.NotificationChannel),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "channel", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Current notification status',
        enum: notification_status_enum_1.NotificationStatus,
        example: notification_status_enum_1.NotificationStatus.SENT,
    }),
    (0, class_validator_1.IsEnum)(notification_status_enum_1.NotificationStatus),
    __metadata("design:type", String)
], NotificationResponseDto.prototype, "status", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Creation timestamp (ISO-8601 UTC)',
        example: '2026-01-15T08:00:00Z',
        format: 'date-time',
    }),
    (0, class_validator_1.IsDate)(),
    __metadata("design:type", Date)
], NotificationResponseDto.prototype, "created_at", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Send timestamp (ISO-8601 UTC)',
        example: '2026-01-15T08:00:05Z',
        required: false,
        format: 'date-time',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDate)(),
    __metadata("design:type", Date)
], NotificationResponseDto.prototype, "sent_at", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Delivery confirmation timestamp (ISO-8601 UTC)',
        example: '2026-01-15T08:00:10Z',
        required: false,
        format: 'date-time',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDate)(),
    __metadata("design:type", Date)
], NotificationResponseDto.prototype, "delivered_at", void 0);
