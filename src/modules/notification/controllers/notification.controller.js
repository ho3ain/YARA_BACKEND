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
exports.NotificationController = void 0;
const common_1 = require("@nestjs/common");
const notificationQuery_service_1 = require("../services/notificationQuery.service");
const notificationStatus_service_1 = require("../services/notificationStatus.service");
const update_notification_status_dto_1 = require("../dto/update-notification-status.dto");
const filter_notification_dto_1 = require("../dto/filter-notification.dto");
const swagger_1 = require("@nestjs/swagger");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let NotificationController = class NotificationController {
    constructor(queryService, statusService) {
        this.queryService = queryService;
        this.statusService = statusService;
    }
    async getUnreadCount(actor) {
        return this.queryService.getUnreadCount(actor.user_id);
    }
    async findAll(filterDto, actor) {
        if (actor.role !== user_role_enum_1.UserRole.ADMIN) {
            filterDto.user_id = actor.user_id;
        }
        return this.queryService.findAll(filterDto);
    }
    async findOne(id, actor) {
        const notification = await this.queryService.findOne(id);
        if (notification.user_id !== actor.user_id &&
            actor.role !== user_role_enum_1.UserRole.ADMIN) {
            throw new common_1.ForbiddenException('You are not authorized to access this notification.');
        }
        return notification;
    }
    async updateStatus(id, updateDto, actor) {
        const notification = await this.queryService.findOne(id);
        if (notification.user_id !== actor.user_id &&
            actor.role !== user_role_enum_1.UserRole.ADMIN) {
            throw new common_1.ForbiddenException('You are not authorized to update this notification.');
        }
        return this.statusService.updateStatus(id, updateDto.status);
    }
    async markAsRead(id, actor) {
        const notification = await this.queryService.findOne(id);
        if (notification.user_id !== actor.user_id &&
            actor.role !== user_role_enum_1.UserRole.ADMIN) {
            throw new common_1.ForbiddenException('You are not authorized to mark this notification as read.');
        }
        return this.statusService.markAsRead(id);
    }
};
exports.NotificationController = NotificationController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('unread-count'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], NotificationController.prototype, "getUnreadCount", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [filter_notification_dto_1.FilterNotificationDto, Object]),
    __metadata("design:returntype", Promise)
], NotificationController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], NotificationController.prototype, "findOne", null);
__decorate([
    (0, common_1.Put)(':id/status'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, update_notification_status_dto_1.UpdateNotificationStatusDto, Object]),
    __metadata("design:returntype", Promise)
], NotificationController.prototype, "updateStatus", null);
__decorate([
    (0, common_1.Put)(':id/read'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], NotificationController.prototype, "markAsRead", null);
exports.NotificationController = NotificationController = __decorate([
    (0, swagger_1.ApiTags)('notifications'),
    (0, common_1.Controller)('notifications'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [notificationQuery_service_1.NotificationQueryService,
        notificationStatus_service_1.NotificationStatusService])
], NotificationController);
