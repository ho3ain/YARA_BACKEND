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
var NotificationWorker_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationWorker = void 0;
const bullmq_1 = require("@nestjs/bullmq");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const notification_queue_1 = require("../queues/notification.queue");
const notificationDispatcher_service_1 = require("../services/notificationDispatcher.service");
const notification_entity_1 = require("src/entities/notification/notification.entity");
/**
 * Notification Worker (NOT-005).
 *
 * Reads from BullMQ and delegates to the Dispatcher. The Dispatcher
 * itself performs the atomic claim + provider call; this worker is a
 * thin transport adapter.
 *
 * Concurrency safety:
 *   - BullMQ guarantees at-most-once delivery per job (jobId is unique).
 *   - The Dispatcher uses an atomic claim on NotificationAttempt to
 *     guarantee that two concurrent invocations of the same job
 *     cannot both reach the provider.
 */
let NotificationWorker = NotificationWorker_1 = class NotificationWorker extends bullmq_1.WorkerHost {
    constructor(dispatcher, notificationRepo) {
        super();
        this.dispatcher = dispatcher;
        this.notificationRepo = notificationRepo;
        this.logger = new common_1.Logger(NotificationWorker_1.name);
    }
    async process(job) {
        if (job.name !== notification_queue_1.NotificationJobs.SEND_NOTIFICATION) {
            return;
        }
        const { notificationId } = job.data;
        const notification = await this.notificationRepo.findOne({
            where: { notification_id: notificationId },
        });
        if (!notification) {
            this.logger.warn(`Notification ${notificationId} not found`);
            return;
        }
        try {
            await this.dispatcher.dispatchNotification(notification);
        }
        catch (error) {
            this.logger.error(`Notification dispatch failed for ${notificationId}: ${error.message}`);
            throw error;
        }
    }
};
exports.NotificationWorker = NotificationWorker;
exports.NotificationWorker = NotificationWorker = NotificationWorker_1 = __decorate([
    (0, common_1.Injectable)(),
    (0, bullmq_1.Processor)(notification_queue_1.NOTIFICATION_QUEUE),
    __param(1, (0, typeorm_1.InjectRepository)(notification_entity_1.Notification)),
    __metadata("design:paramtypes", [notificationDispatcher_service_1.NotificationDispatcherService,
        typeorm_2.Repository])
], NotificationWorker);
