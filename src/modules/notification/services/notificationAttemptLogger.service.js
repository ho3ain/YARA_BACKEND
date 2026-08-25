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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationAttemptLoggerService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const notification_attempt_entity_1 = require("src/entities/notification/notification-attempt.entity");
const crypto_1 = require("crypto");
/**
 * Notification Attempt Logger (legacy adapter).
 *
 * The new canonical dispatch path uses `NotificationClaimService` for
 * atomic state transitions. This service remains as a convenience for
 * ad-hoc logging (e.g. tests, manual re-runs).
 *
 * Status values follow the canonical `NotificationAttemptStatus`:
 * `PROVIDER_ACCEPTED`, `DELIVERED`, `REJECTED`, `FAILED`, `DEAD_LETTERED`.
 */
let NotificationAttemptLoggerService = class NotificationAttemptLoggerService {
    constructor(attemptRepo) {
        this.attemptRepo = attemptRepo;
    }
    async logAccepted(notification, provider, latencyMs) {
        await this.attemptRepo.save({
            notification_id: notification.notification_id,
            attempt_number: await this.nextAttemptNumber(notification.notification_id),
            channel: notification.channel,
            provider,
            status: 'PROVIDER_ACCEPTED',
            latency_ms: latencyMs,
            error_message: null,
            user_id: notification.user_id,
            patient_id: notification.patient_id ?? null,
            reminder_id: notification.reminder_id ?? null,
            reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
            idempotency_key: `manual-${(0, crypto_1.randomUUID)()}`,
        });
    }
    async logDelivered(notification, provider, latencyMs) {
        await this.attemptRepo.save({
            notification_id: notification.notification_id,
            attempt_number: await this.nextAttemptNumber(notification.notification_id),
            channel: notification.channel,
            provider,
            status: 'DELIVERED',
            latency_ms: latencyMs,
            error_message: null,
            user_id: notification.user_id,
            patient_id: notification.patient_id ?? null,
            reminder_id: notification.reminder_id ?? null,
            reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
            idempotency_key: `manual-${(0, crypto_1.randomUUID)()}`,
        });
    }
    async logFailure(notification, provider, latencyMs, error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await this.attemptRepo.save({
            notification_id: notification.notification_id,
            attempt_number: await this.nextAttemptNumber(notification.notification_id),
            channel: notification.channel,
            provider,
            status: 'FAILED',
            latency_ms: latencyMs,
            error_message: errorMessage,
            user_id: notification.user_id,
            patient_id: notification.patient_id ?? null,
            reminder_id: notification.reminder_id ?? null,
            reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
            idempotency_key: `manual-${(0, crypto_1.randomUUID)()}`,
        });
    }
    async nextAttemptNumber(notificationId) {
        const last = await this.attemptRepo.findOne({
            where: { notification_id: notificationId },
            order: { attempt_number: 'DESC' },
        });
        return (last?.attempt_number ?? 0) + 1;
    }
};
exports.NotificationAttemptLoggerService = NotificationAttemptLoggerService;
exports.NotificationAttemptLoggerService = NotificationAttemptLoggerService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_attempt_entity_1.NotificationAttempt)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], NotificationAttemptLoggerService);
