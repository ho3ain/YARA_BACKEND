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
exports.NotificationAdminController = void 0;
const common_1 = require("@nestjs/common");
const notificationCreator_service_1 = require("../services/notificationCreator.service");
const create_notification_dto_1 = require("../dto/create-notification.dto");
const notification_entity_1 = require("../../../entities/notification/notification.entity");
const swagger_1 = require("@nestjs/swagger");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let NotificationAdminController = class NotificationAdminController {
    constructor(creatorService) {
        this.creatorService = creatorService;
    }
    async create(actor, createNotificationDto) {
        // Admin-triggered notifications may have no patient_id; pass through.
        void actor;
        return this.creatorService.create({
            ...createNotificationDto,
        });
    }
};
exports.NotificationAdminController = NotificationAdminController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)(),
    (0, swagger_1.ApiOperation)({ summary: 'Create a new notification manually (Admin only)' }),
    (0, swagger_1.ApiResponse)({
        status: 201,
        type: [notification_entity_1.Notification],
    }),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_notification_dto_1.CreateNotificationDto]),
    __metadata("design:returntype", Promise)
], NotificationAdminController.prototype, "create", null);
exports.NotificationAdminController = NotificationAdminController = __decorate([
    (0, swagger_1.ApiTags)('notifications-admin'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('admin/notifications'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [notificationCreator_service_1.NotificationCreatorService])
], NotificationAdminController);
