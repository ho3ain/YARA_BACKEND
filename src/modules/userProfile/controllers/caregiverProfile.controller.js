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
exports.CaregiverProfileController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const caregiver_service_1 = require("../services/caregiver.service");
const userSettings_service_1 = require("../services/userSettings.service");
const update_caregiver_profile_dto_1 = require("../dto/update-caregiver-profile.dto");
const update_notification_preferences_dto_1 = require("../../notification/dto/update-notification-preferences.dto");
let CaregiverProfileController = class CaregiverProfileController {
    constructor(caregiverService, preferencesService) {
        this.caregiverService = caregiverService;
        this.preferencesService = preferencesService;
    }
    getCaregiverMe(user) {
        return this.caregiverService.getCaregiverMe(user.user_id);
    }
    updateCaregiverMe(user, dto) {
        return this.caregiverService.updateCaregiverMe(user.user_id, dto);
    }
    acceptInvite(user, token) {
        return this.caregiverService.acceptCaregiverInvite(token, user.user_id);
    }
    getMyNotificationPreferences(user) {
        return this.preferencesService.getNotificationPreferences(user.user_id);
    }
    updateMyNotificationPreferences(user, dto) {
        return this.preferencesService.updateNotificationPreferences(user.user_id, dto);
    }
};
exports.CaregiverProfileController = CaregiverProfileController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CaregiverProfileController.prototype, "getCaregiverMe", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Patch)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_caregiver_profile_dto_1.UpdateCaregiverProfileDto]),
    __metadata("design:returntype", void 0)
], CaregiverProfileController.prototype, "updateCaregiverMe", null);
__decorate([
    (0, common_1.Post)('invite/accept'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)('token')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CaregiverProfileController.prototype, "acceptInvite", null);
__decorate([
    (0, common_1.Get)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CaregiverProfileController.prototype, "getMyNotificationPreferences", null);
__decorate([
    (0, common_1.Patch)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_notification_preferences_dto_1.UpdateNotificationPreferencesDto]),
    __metadata("design:returntype", void 0)
], CaregiverProfileController.prototype, "updateMyNotificationPreferences", null);
exports.CaregiverProfileController = CaregiverProfileController = __decorate([
    (0, swagger_1.ApiTags)('caregiver-profile'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('caregiver/profile'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('caregiver'),
    __metadata("design:paramtypes", [caregiver_service_1.CaregiverService,
        userSettings_service_1.UserPreferencesService])
], CaregiverProfileController);
