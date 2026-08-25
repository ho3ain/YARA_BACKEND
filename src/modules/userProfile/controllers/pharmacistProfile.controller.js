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
exports.PharmacistProfileController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const pharmacistProfile_service_1 = require("../services/pharmacistProfile.service");
const userSettings_service_1 = require("../services/userSettings.service");
const update_pharmacist_profile_dto_1 = require("../dto/update-pharmacist-profile.dto");
const update_notification_preferences_dto_1 = require("../../notification/dto/update-notification-preferences.dto");
let PharmacistProfileController = class PharmacistProfileController {
    constructor(pharmacistService, preferencesService) {
        this.pharmacistService = pharmacistService;
        this.preferencesService = preferencesService;
    }
    getPharmacistMe(user) {
        return this.pharmacistService.getPharmacistMe(user.user_id);
    }
    updatePharmacistMe(user, dto) {
        return this.pharmacistService.updatePharmacistMe(user.user_id, dto);
    }
    getMyNotificationPreferences(user) {
        return this.preferencesService.getNotificationPreferences(user.user_id);
    }
    updateMyNotificationPreferences(user, dto) {
        return this.preferencesService.updateNotificationPreferences(user.user_id, dto);
    }
};
exports.PharmacistProfileController = PharmacistProfileController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PharmacistProfileController.prototype, "getPharmacistMe", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Patch)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_pharmacist_profile_dto_1.UpdatePharmacistProfileDto]),
    __metadata("design:returntype", void 0)
], PharmacistProfileController.prototype, "updatePharmacistMe", null);
__decorate([
    (0, common_1.Get)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PharmacistProfileController.prototype, "getMyNotificationPreferences", null);
__decorate([
    (0, common_1.Patch)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_notification_preferences_dto_1.UpdateNotificationPreferencesDto]),
    __metadata("design:returntype", void 0)
], PharmacistProfileController.prototype, "updateMyNotificationPreferences", null);
exports.PharmacistProfileController = PharmacistProfileController = __decorate([
    (0, swagger_1.ApiTags)('pharmacist-profile'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('pharmacist/profile') // مسیر اصلاح شده برای داروساز
    ,
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('pharmacist'),
    __metadata("design:paramtypes", [pharmacistProfile_service_1.PharmacistProfileService,
        userSettings_service_1.UserPreferencesService])
], PharmacistProfileController);
