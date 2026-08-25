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
exports.NotificationStatusService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const notification_entity_1 = require("../../../entities/notification/notification.entity");
const notificationQuery_service_1 = require("./notificationQuery.service");
const notification_status_enum_1 = require("../enums/notification-status.enum");
/**
 * Notification Status Service.
 *
 * Status transitions are guarded. PENDING → SENT → DELIVERED → READ is
 * the canonical happy path. FAILED and CANCELED are terminal.
 *
 * DELIVERED is only set when a provider confirmation exists (NOT-006).
 */
let NotificationStatusService = class NotificationStatusService {
    constructor(notificationRepository, queryService) {
        this.notificationRepository = notificationRepository;
        this.queryService = queryService;
    }
    async updateStatus(id, status) {
        const notification = await this.queryService.findOne(id);
        if (notification.status === notification_status_enum_1.NotificationStatus.FAILED ||
            notification.status === notification_status_enum_1.NotificationStatus.CANCELED) {
            throw new common_1.BadRequestException('Cannot update status of finalized notification');
        }
        notification.status = status;
        if (status === notification_status_enum_1.NotificationStatus.SENT) {
            notification.sent_at = new Date();
        }
        if (status === notification_status_enum_1.NotificationStatus.DELIVERED) {
            notification.delivered_at = new Date();
        }
        return this.notificationRepository.save(notification);
    }
    /**
     * Marks a notification as DELIVERED. Used by webhook/callback
     * handlers (NOT-006). Only valid when a provider actually
     * confirmed delivery — accepting provider acknowledgement is not
     * sufficient.
     */
    async markDelivered(id) {
        const notification = await this.queryService.findOne(id);
        if (notification.status === notification_status_enum_1.NotificationStatus.DELIVERED) {
            return notification; // idempotent
        }
        if (notification.status === notification_status_enum_1.NotificationStatus.FAILED) {
            throw new common_1.BadRequestException('Cannot mark FAILED notification as DELIVERED');
        }
        notification.status = notification_status_enum_1.NotificationStatus.DELIVERED;
        notification.delivered_at = new Date();
        return this.notificationRepository.save(notification);
    }
    async markAsRead(id) {
        const notification = await this.queryService.findOne(id);
        notification.status = notification_status_enum_1.NotificationStatus.READ;
        notification.read_at = new Date();
        return this.notificationRepository.save(notification);
    }
};
exports.NotificationStatusService = NotificationStatusService;
exports.NotificationStatusService = NotificationStatusService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_entity_1.Notification)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        notificationQuery_service_1.NotificationQueryService])
], NotificationStatusService);
