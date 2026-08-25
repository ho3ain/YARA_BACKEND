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
var NotificationClaimService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationClaimService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const crypto_1 = require("crypto");
const notification_attempt_entity_1 = require("../../../entities/notification/notification-attempt.entity");
/**
 * Notification Claim Service (NOT-005).
 *
 * Implements atomic, race-safe claim semantics for NotificationAttempts.
 *
 * The atomic claim uses a single conditional UPDATE:
 *
 *   UPDATE notification_attempts
 *   SET status = 'CLAIMED', claim_token = $1, claimed_at = NOW(),
 *       claim_expires_at = NOW() + interval
 *   WHERE attempt_id = $2
 *     AND (status = 'PROCESSING' OR claim_expires_at IS NULL OR claim_expires_at < NOW())
 *
 * If the UPDATE affects 0 rows, another worker already holds the claim.
 *
 * The claim_expires_at guards against worker crashes. A stale claim is
 * recoverable by any worker that wins the next atomic update.
 */
let NotificationClaimService = NotificationClaimService_1 = class NotificationClaimService {
    constructor(attemptRepo) {
        this.attemptRepo = attemptRepo;
    }
    /**
     * Attempts to atomically claim the given attempt. Returns the new
     * claim token on success, or null if another worker already holds it.
     */
    async tryClaim(attemptId) {
        const token = (0, crypto_1.randomUUID)();
        const expiresAt = new Date(Date.now() + NotificationClaimService_1.CLAIM_TTL_MS);
        const result = await this.attemptRepo
            .createQueryBuilder()
            .update(notification_attempt_entity_1.NotificationAttempt)
            .set({
            status: 'CLAIMED',
            claim_token: token,
            claimed_at: () => 'NOW()',
            claim_expires_at: expiresAt,
        })
            .where('attempt_id = :id', { id: attemptId })
            .andWhere('(status = :ready OR (claim_expires_at IS NOT NULL AND claim_expires_at < NOW()))', { ready: 'PROCESSING' })
            .execute();
        if (!result.affected) {
            return null;
        }
        return token;
    }
    /**
     * Transitions the attempt from CLAIMED to PROCESSING. Returns true on
     * success, false if the claim is no longer valid.
     */
    async startProcessing(attemptId, claimToken) {
        const result = await this.attemptRepo
            .createQueryBuilder()
            .update(notification_attempt_entity_1.NotificationAttempt)
            .set({
            status: 'PROCESSING',
            started_at: () => 'NOW()',
        })
            .where('attempt_id = :id', { id: attemptId })
            .andWhere('claim_token = :token', { token: claimToken })
            .andWhere('claim_expires_at > NOW()')
            .execute();
        return Boolean(result.affected);
    }
    /**
     * Releases a claim without changing status (e.g. on transient error).
     * Returns true on success.
     */
    async releaseClaim(attemptId, claimToken) {
        const result = await this.attemptRepo
            .createQueryBuilder()
            .update(notification_attempt_entity_1.NotificationAttempt)
            .set({
            status: 'PROCESSING',
            claim_token: null,
            claimed_at: null,
            claim_expires_at: null,
        })
            .where('attempt_id = :id', { id: attemptId })
            .andWhere('claim_token = :token', { token: claimToken })
            .execute();
        return Boolean(result.affected);
    }
    /**
     * Finalises the attempt. `status` must be one of the canonical
     * terminal statuses. Returns true on success.
     */
    async finalise(attemptId, claimToken, nextStatus, payload) {
        const result = await this.attemptRepo
            .createQueryBuilder()
            .update(notification_attempt_entity_1.NotificationAttempt)
            .set({
            status: nextStatus,
            finished_at: () => 'NOW()',
            latency_ms: payload.latency_ms,
            error_message: payload.error_message ?? null,
            error_code: payload.error_code ?? null,
            provider_response: payload.provider_response
                ? payload.provider_response
                : null,
            claim_token: null,
            claim_expires_at: null,
        })
            .where('attempt_id = :id', { id: attemptId })
            .andWhere('claim_token = :token', { token: claimToken })
            .execute();
        return Boolean(result.affected);
    }
};
exports.NotificationClaimService = NotificationClaimService;
NotificationClaimService.CLAIM_TTL_MS = 5 * 60 * 1000; // 5 minutes
exports.NotificationClaimService = NotificationClaimService = NotificationClaimService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_attempt_entity_1.NotificationAttempt)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], NotificationClaimService);
