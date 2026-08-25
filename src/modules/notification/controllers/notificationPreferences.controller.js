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
exports.NotificationPreferencesController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const notificationPreferences_service_1 = require("../services/notificationPreferences.service");
const update_notification_preferences_dto_1 = require("../dto/update-notification-preferences.dto");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
let NotificationPreferencesController = class NotificationPreferencesController {
    constructor(preferencesService) {
        this.preferencesService = preferencesService;
    }
    async getMyPreferences(actor) {
        return this.preferencesService.getUserPreferences(actor.user_id);
    }
    async updateMyPreferences(actor, dto) {
        return this.preferencesService.updateNotificationPreferences(actor.user_id, dto);
    }
};
exports.NotificationPreferencesController = NotificationPreferencesController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('me'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], NotificationPreferencesController.prototype, "getMyPreferences", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Put)('me'),
    (0, roles_decorator_1.Roles)(user_role_enum_1.UserRole.PATIENT, user_role_enum_1.UserRole.ADMIN),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_notification_preferences_dto_1.UpdateNotificationPreferencesDto]),
    __metadata("design:returntype", Promise)
], NotificationPreferencesController.prototype, "updateMyPreferences", null);
exports.NotificationPreferencesController = NotificationPreferencesController = __decorate([
    (0, swagger_1.ApiTags)('notification'),
    (0, common_1.Controller)('notifications/preferences'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [notificationPreferences_service_1.NotificationPreferencesService])
], NotificationPreferencesController);
