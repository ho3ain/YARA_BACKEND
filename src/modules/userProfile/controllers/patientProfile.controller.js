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
exports.PatientProfileController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_access_guard_1 = require("../../auth/guards/jwt-access.guard");
const roles_guard_1 = require("../../auth/guards/roles.guard");
const roles_decorator_1 = require("../../auth/decorators/roles.decorator");
const user_decorator_1 = require("../../auth/decorators/user.decorator");
const patientProfile_service_1 = require("../services/patientProfile.service");
const caregiver_service_1 = require("../services/caregiver.service");
const userSettings_service_1 = require("../services/userSettings.service");
const update_patient_profile_dto_1 = require("../dto/update-patient-profile.dto");
const add_patient_caregiver_dto_1 = require("../dto/add-patient-caregiver.dto");
const update_patient_caregiver_permissions_dto_1 = require("../dto/update-patient-caregiver-permissions.dto");
const invite_caregiver_dto_1 = require("../dto/invite-caregiver.dto");
const update_notification_preferences_dto_1 = require("../../notification/dto/update-notification-preferences.dto");
let PatientProfileController = class PatientProfileController {
    constructor(patientService, caregiverService, preferencesService) {
        this.patientService = patientService;
        this.caregiverService = caregiverService;
        this.preferencesService = preferencesService;
    }
    createPatientMe(user, dto) {
        return this.patientService.createSelfPatient(user.user_id, dto);
    }
    getPatientMe(user) {
        return this.patientService.getPatientMe(user.user_id);
    }
    // ✅ نسخه Enterprise (با completion)
    getPatientMeWithCompletion(user) {
        return this.patientService.getPatientProfileWithCompletion(user.user_id);
    }
    updatePatientMe(user, dto) {
        return this.patientService.updatePatientMe(user.user_id, dto);
    }
    // ✅ Pagination اضافه شد
    listCaregivers(user, page = 1, limit = 10) {
        return this.caregiverService.listPatientCaregivers(user.user_id, Number(page), Number(limit));
    }
    addCaregiver(user, dto) {
        return this.caregiverService.addPatientCaregiver(user.user_id, dto.caregiver_id, dto.permissions);
    }
    updateCaregiverPermissions(user, caregiverId, dto) {
        return this.caregiverService.updatePatientCaregiverPermissions(user.user_id, caregiverId, dto.permissions);
    }
    deleteCaregiver(user, caregiverId) {
        return this.caregiverService.deletePatientCaregiver(user.user_id, caregiverId);
    }
    inviteCaregiver(user, dto) {
        return this.caregiverService.inviteCaregiver(user.user_id, dto.email, dto.permissions ?? []);
    }
    getMyNotificationPreferences(user) {
        return this.preferencesService.getNotificationPreferences(user.user_id);
    }
    updateMyNotificationPreferences(user, dto) {
        return this.preferencesService.updateNotificationPreferences(user.user_id, dto);
    }
};
exports.PatientProfileController = PatientProfileController;
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_patient_profile_dto_1.UpdatePatientProfileDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "createPatientMe", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "getPatientMe", null);
__decorate([
    (0, common_1.Get)('me/with-completion'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "getPatientMeWithCompletion", null);
__decorate([
    (0, common_1.Patch)('me'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_patient_profile_dto_1.UpdatePatientProfileDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "updatePatientMe", null);
__decorate([
    (0, common_1.Get)('caregivers'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "listCaregivers", null);
__decorate([
    (0, common_1.Post)('caregivers'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, add_patient_caregiver_dto_1.AddPatientCaregiverDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "addCaregiver", null);
__decorate([
    (0, common_1.Patch)('caregivers/:caregiverId'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('caregiverId')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, update_patient_caregiver_permissions_dto_1.UpdatePatientCaregiverPermissionsDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "updateCaregiverPermissions", null);
__decorate([
    (0, common_1.Delete)('caregivers/:caregiverId'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Param)('caregiverId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "deleteCaregiver", null);
__decorate([
    (0, common_1.Post)('invite'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invite_caregiver_dto_1.InviteCaregiverDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "inviteCaregiver", null);
__decorate([
    (0, common_1.Get)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "getMyNotificationPreferences", null);
__decorate([
    (0, common_1.Patch)('notifications'),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_notification_preferences_dto_1.UpdateNotificationPreferencesDto]),
    __metadata("design:returntype", void 0)
], PatientProfileController.prototype, "updateMyNotificationPreferences", null);
exports.PatientProfileController = PatientProfileController = __decorate([
    (0, swagger_1.ApiTags)('patient-profile'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.Controller)('patient/profile'),
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('patient'),
    __metadata("design:paramtypes", [patientProfile_service_1.PatientProfileService,
        caregiver_service_1.CaregiverService,
        userSettings_service_1.UserPreferencesService])
], PatientProfileController);
