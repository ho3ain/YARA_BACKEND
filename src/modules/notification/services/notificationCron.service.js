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
var NotificationCronService_1;
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationCronService = void 0;
const common_1 = require("@nestjs/common");
const schedule_1 = require("@nestjs/schedule");
const typeorm_1 = require("@nestjs/typeorm");
const bullmq_1 = require("@nestjs/bullmq");
const bullmq_2 = require("bullmq");
const typeorm_2 = require("typeorm");
const config_1 = require("@nestjs/config");
const notification_entity_1 = require("../../../entities/notification/notification.entity");
const notification_attempt_entity_1 = require("../../../entities/notification/notification-attempt.entity");
const notification_queue_1 = require("../queues/notification.queue");
/**
 * Notification Cron Service (NOT-005, NEW-01).
 *
 * Recovery sweep for stuck notifications:
 *   - Notifications in PENDING for too long are re-enqueued. The
 *     Notification.idempotency_key (set by the Creator) prevents
 *     duplicate processing on the worker side.
 *   - Stale CLAIMED attempts (claim_expires_at < NOW) are released.
 *
 * The cron MUST NOT race with the Worker. The atomic claim
 * guarantees that only one worker can transition PROCESSING; this
 * sweep simply ensures that forgotten PENDING rows eventually
 * re-enter the pipeline.
 *
 * Redis is optional: if BullModule was not configured (no
 * REDIS_HOST), the cron logs and returns. The rest of the recovery
 * (stale-claim release) still runs.
 */
let NotificationCronService = NotificationCronService_1 = class NotificationCronService {
    constructor(notificationRepository, attemptRepository, config, notificationQueue) {
        this.notificationRepository = notificationRepository;
        this.attemptRepository = attemptRepository;
        this.config = config;
        this.notificationQueue = notificationQueue;
        this.logger = new common_1.Logger(NotificationCronService_1.name);
        this.STUCK_AFTER_MIN = 15;
        this.WORKER_BATCH = 100;
    }
    async recoverStuck() {
        const stuckBefore = new Date(Date.now() - this.STUCK_AFTER_MIN * 60 * 1000);
        // 1. Find stuck PENDING notifications.
        const stuck = await this.notificationRepository
            .createQueryBuilder('n')
            .where('n.status = :status', { status: 'pending' })
            .andWhere('n.created_at < :stuckBefore', { stuckBefore })
            .take(this.WORKER_BATCH)
            .getMany();
        // 2. Re-dispatch via the canonical queue. The worker is
        // race-safe via NotificationClaimService.
        if (stuck.length) {
            if (!this.notificationQueue) {
                this.logger.warn(`Found ${stuck.length} PENDING notifications but Redis is not configured (REDIS_HOST unset); skipping re-dispatch. Stale-claim release still runs.`);
            }
            else {
                let enqueued = 0;
                for (const n of stuck) {
                    // Idempotency: the notification has its own idempotency_key
                    // (set by the Creator). The Bull job itself is given a
                    // unique jobId derived from notification_id so BullMQ
                    // also dedupes at the queue layer.
                    try {
                        await this.notificationQueue.add(notification_queue_1.NotificationJobs.SEND_NOTIFICATION, { notificationId: n.notification_id }, {
                            jobId: `recover-${n.notification_id}`,
                            removeOnComplete: true,
                            removeOnFail: false,
                            attempts: 5,
                            backoff: { type: 'exponential', delay: 5000 },
                        });
                        enqueued++;
                    }
                    catch (err) {
                        this.logger.warn(`Failed to re-dispatch notification ${n.notification_id}: ${err.message}`);
                    }
                }
                this.logger.log(`Re-dispatched ${enqueued} stuck notification(s) (Redis available)`);
            }
        }
        // 3. Release stale claims so the next sweep can pick them up.
        //    PH1-CONC-005: We also reset `status` to 'PROCESSING' (or
        //    back to 'CLAIMED' — we use 'PROCESSING' which is the
        //    canonical "ready to be re-claimed" status per
        //    NotificationClaimService.tryClaim). This ensures the
        //    tryClaim WHERE clause matches on the next attempt.
        const released = await this.attemptRepository
            .createQueryBuilder()
            .update(notification_attempt_entity_1.NotificationAttempt)
            .set({
            status: 'PROCESSING',
            claim_token: null,
            claim_expires_at: null,
        })
            .where('claim_expires_at IS NOT NULL')
            .andWhere('claim_expires_at < NOW()')
            .execute();
        if (released.affected) {
            this.logger.log(`Released ${released.affected} stale claim(s) for retry`);
        }
    }
};
exports.NotificationCronService = NotificationCronService;
__decorate([
    (0, schedule_1.Cron)(schedule_1.CronExpression.EVERY_5_MINUTES),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], NotificationCronService.prototype, "recoverStuck", null);
exports.NotificationCronService = NotificationCronService = NotificationCronService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_entity_1.Notification)),
    __param(1, (0, typeorm_1.InjectRepository)(notification_attempt_entity_1.NotificationAttempt)),
    __param(3, (0, bullmq_1.InjectQueue)(notification_queue_1.NOTIFICATION_QUEUE)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        config_1.ConfigService, typeof (_a = typeof bullmq_2.Queue !== "undefined" && bullmq_2.Queue) === "function" ? _a : Object])
], NotificationCronService);
