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
var NotificationDispatcherService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationDispatcherService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const notification_entity_1 = require("src/entities/notification/notification.entity");
const notification_attempt_entity_1 = require("src/entities/notification/notification-attempt.entity");
const notification_status_enum_1 = require("../enums/notification-status.enum");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
const notificationDedup_service_1 = require("./notificationDedup.service");
const notificationRateLimiter_service_1 = require("./notificationRateLimiter.service");
const notificationMetrics_service_1 = require("./notificationMetrics.service");
const notificationClaim_service_1 = require("./notificationClaim.service");
const smsProvider_service_1 = require("../providers/smsProvider.service");
const emailProvider_service_1 = require("../providers/emailProvider.service");
const pushProvider_service_1 = require("../providers/pushProvider.service");
/**
 * Notification Dispatcher (NOT-005, NOT-006).
 *
 * Responsibilities:
 *   1. Create the canonical NotificationAttempt record (with idempotency_key).
 *   2. Atomically claim the attempt (NOT-005).
 *   3. Invoke the provider.
 *   4. Map the ProviderResult to NotificationAttempt.status and
 *      Notification.status (NOT-006).
 *
 * `PROVIDER_ACCEPTED` is distinct from `DELIVERED`. Providers that do
 * not support delivery confirmation can never transition a Notification
 * to DELIVERED; that requires a webhook/callback handled by
 * NotificationDeliveryService (out of scope for the dispatcher).
 */
let NotificationDispatcherService = NotificationDispatcherService_1 = class NotificationDispatcherService {
    constructor(dedupService, rateLimiter, metrics, claimService, smsProvider, emailProvider, pushProvider, attemptRepo, notificationRepo) {
        this.dedupService = dedupService;
        this.rateLimiter = rateLimiter;
        this.metrics = metrics;
        this.claimService = claimService;
        this.smsProvider = smsProvider;
        this.emailProvider = emailProvider;
        this.pushProvider = pushProvider;
        this.attemptRepo = attemptRepo;
        this.notificationRepo = notificationRepo;
        this.logger = new common_1.Logger(NotificationDispatcherService_1.name);
    }
    /**
     * Creates an attempt for the notification and dispatches it.
     * Idempotent: if an attempt with the same idempotency_key already
     * exists for this notification, that attempt is reused.
     */
    async dispatchNotification(notification) {
        const dedupKey = `${notification.user_id}_${notification.channel}_${notification.template_id ?? 'none'}_${notification.medication_plan_id ?? 'none'}`;
        if (this.dedupService.isDuplicate(dedupKey, 30)) {
            this.logger.warn(`Duplicate notification skipped: ${dedupKey}`);
            return;
        }
        if (!this.rateLimiter.allow()) {
            throw new Error('Rate limit exceeded');
        }
        const attempt = await this.getOrCreateAttempt(notification);
        const claimToken = await this.claimService.tryClaim(attempt.attempt_id);
        if (!claimToken) {
            this.logger.warn(`Could not claim attempt ${attempt.attempt_id}; another worker holds it`);
            return;
        }
        const started = await this.claimService.startProcessing(attempt.attempt_id, claimToken);
        if (!started) {
            this.logger.warn(`Claim ${claimToken} for ${attempt.attempt_id} was invalidated before start`);
            return;
        }
        const provider = this.selectProvider(notification.channel);
        const providerName = provider.getName();
        const startTime = Date.now();
        let result;
        try {
            result = await provider.send(notification);
        }
        catch (err) {
            const latency = Date.now() - startTime;
            const errorMessage = err instanceof Error ? err.message : String(err);
            await this.claimService.finalise(attempt.attempt_id, claimToken, 'FAILED', {
                latency_ms: latency,
                error_message: errorMessage,
                error_code: 'PROVIDER_EXCEPTION',
            });
            this.metrics.incrementFailed();
            this.logger.error(`Provider ${providerName} threw for notification ${notification.notification_id}: ${errorMessage}`);
            return;
        }
        const latency = Date.now() - startTime;
        const nextAttemptStatus = this.mapProviderResultToAttemptStatus(result.status);
        const nextNotificationStatus = this.mapProviderResultToNotificationStatus(result.status, provider.supportsDeliveryConfirmation());
        await this.claimService.finalise(attempt.attempt_id, claimToken, nextAttemptStatus, {
            latency_ms: latency,
            error_message: result.error_message,
            error_code: result.error_code,
            provider_response: {
                provider_message_id: result.provider_message_id,
                ...(result.metadata ?? {}),
            },
        });
        await this.notificationRepo.update(notification.notification_id, {
            status: nextNotificationStatus,
            sent_at: nextNotificationStatus !== notification_status_enum_1.NotificationStatus.PENDING ? new Date() : notification.sent_at ?? null,
            delivered_at: nextNotificationStatus === notification_status_enum_1.NotificationStatus.DELIVERED
                ? new Date()
                : notification.delivered_at ?? null,
        });
        if (nextNotificationStatus === notification_status_enum_1.NotificationStatus.SENT || nextNotificationStatus === notification_status_enum_1.NotificationStatus.DELIVERED) {
            this.metrics.incrementSent();
        }
    }
    async getOrCreateAttempt(notification) {
        const idempotencyKey = `notif-${notification.notification_id}-${notification.channel}`;
        const existing = await this.attemptRepo.findOne({
            where: { idempotency_key: idempotencyKey },
        });
        if (existing)
            return existing;
        const last = await this.attemptRepo.findOne({
            where: { notification_id: notification.notification_id },
            order: { attempt_number: 'DESC' },
        });
        const nextNumber = (last?.attempt_number ?? 0) + 1;
        return this.attemptRepo.save(this.attemptRepo.create({
            notification_id: notification.notification_id,
            attempt_number: nextNumber,
            channel: notification.channel,
            provider: this.providerNameForChannel(notification.channel),
            status: 'PROCESSING',
            user_id: notification.user_id,
            patient_id: notification.patient_id ?? null,
            reminder_id: notification.reminder_id ?? null,
            reminder_occurrence_id: notification.reminder_occurrence_id ?? null,
            idempotency_key: idempotencyKey,
        }));
    }
    selectProvider(channel) {
        switch (channel) {
            case notification_channel_enum_1.NotificationChannel.SMS:
                return this.smsProvider;
            case notification_channel_enum_1.NotificationChannel.EMAIL:
                return this.emailProvider;
            case notification_channel_enum_1.NotificationChannel.PUSH:
                return this.pushProvider;
            case notification_channel_enum_1.NotificationChannel.IN_APP:
                // IN_APP is a database-only channel; should not go through the
                // dispatcher. The creator service can short-circuit IN_APP
                // before reaching here.
                throw new Error('IN_APP notifications do not require provider dispatch');
            default:
                throw new Error('Unsupported channel');
        }
    }
    providerNameForChannel(channel) {
        switch (channel) {
            case notification_channel_enum_1.NotificationChannel.SMS:
                return this.smsProvider.getName();
            case notification_channel_enum_1.NotificationChannel.EMAIL:
                return this.emailProvider.getName();
            case notification_channel_enum_1.NotificationChannel.PUSH:
                return this.pushProvider.getName();
            default:
                return 'IN_APP';
        }
    }
    mapProviderResultToAttemptStatus(s) {
        switch (s) {
            case 'ACCEPTED':
                return 'PROVIDER_ACCEPTED';
            case 'DELIVERED':
                return 'DELIVERED';
            case 'REJECTED':
                return 'REJECTED';
            case 'FAILED':
                return 'FAILED';
            case 'UNKNOWN':
            default:
                return 'PROVIDER_ACCEPTED';
        }
    }
    mapProviderResultToNotificationStatus(s, supportsDeliveryConfirmation) {
        switch (s) {
            case 'ACCEPTED':
                return notification_status_enum_1.NotificationStatus.SENT;
            case 'DELIVERED':
                return notification_status_enum_1.NotificationStatus.DELIVERED;
            case 'REJECTED':
                return notification_status_enum_1.NotificationStatus.FAILED;
            case 'FAILED':
                return notification_status_enum_1.NotificationStatus.FAILED;
            case 'UNKNOWN':
            default:
                return supportsDeliveryConfirmation
                    ? notification_status_enum_1.NotificationStatus.SENT
                    : notification_status_enum_1.NotificationStatus.SENT;
        }
    }
};
exports.NotificationDispatcherService = NotificationDispatcherService;
exports.NotificationDispatcherService = NotificationDispatcherService = NotificationDispatcherService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(7, (0, typeorm_1.InjectRepository)(notification_attempt_entity_1.NotificationAttempt)),
    __param(8, (0, typeorm_1.InjectRepository)(notification_entity_1.Notification)),
    __metadata("design:paramtypes", [notificationDedup_service_1.NotificationDedupService,
        notificationRateLimiter_service_1.NotificationRateLimiterService,
        notificationMetrics_service_1.NotificationMetricsService,
        notificationClaim_service_1.NotificationClaimService,
        smsProvider_service_1.SmsProviderService,
        emailProvider_service_1.EmailProviderService,
        pushProvider_service_1.PushProviderService,
        typeorm_2.Repository,
        typeorm_2.Repository])
], NotificationDispatcherService);
