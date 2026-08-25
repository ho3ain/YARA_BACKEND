"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserProfileModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
/* controllers */
const caregiverProfile_controller_1 = require("./controllers/caregiverProfile.controller");
const patientProfile_controller_1 = require("./controllers/patientProfile.controller");
const pharmacistProfile_controller_1 = require("./controllers/pharmacistProfile.controller");
/* services */
const caregiver_service_1 = require("./services/caregiver.service");
const patientProfile_service_1 = require("./services/patientProfile.service");
const pharmacistProfile_service_1 = require("./services/pharmacistProfile.service");
const patientAccess_service_1 = require("./services/patientAccess.service");
const profileCompletion_service_1 = require("./services/profileCompletion.service");
const profileEvents_service_1 = require("./services/profileEvents.service");
const userSettings_service_1 = require("./services/userSettings.service");
/* listeners */
const profileAudit_listener_1 = require("./listeners/profileAudit.listener");
/* entities */
const patient_entity_1 = require("../../entities/user-profiles/patient.entity");
const caregiver_entity_1 = require("../../entities/user-profiles/caregiver.entity");
const patient_caregiver_entity_1 = require("../../entities/user-profiles/patient-caregiver.entity");
const caregiver_invite_entity_1 = require("../../entities/user-profiles/caregiver-invite.entity");
const patient_caregiver_audit_logs_entity_1 = require("../../entities/user-profiles/patient-caregiver-audit-logs.entity");
const notification_preferences_entity_1 = require("../../entities/user-profiles/notification-preferences.entity");
const pharmacist_entity_1 = require("src/entities/user-profiles/pharmacist.entity");
const pharmacistContext_service_1 = require("../prescription/services/pharmacistContext.service");
let UserProfileModule = class UserProfileModule {
};
exports.UserProfileModule = UserProfileModule;
exports.UserProfileModule = UserProfileModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                patient_entity_1.Patient,
                caregiver_entity_1.Caregiver,
                patient_caregiver_entity_1.PatientCaregiver,
                caregiver_invite_entity_1.CaregiverInvite,
                patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog,
                notification_preferences_entity_1.NotificationPreferences,
                pharmacist_entity_1.Pharmacist,
            ]),
        ],
        controllers: [
            caregiverProfile_controller_1.CaregiverProfileController,
            patientProfile_controller_1.PatientProfileController,
            pharmacistProfile_controller_1.PharmacistProfileController,
        ],
        providers: [
            /* core services */
            patientProfile_service_1.PatientProfileService,
            caregiver_service_1.CaregiverService,
            pharmacistProfile_service_1.PharmacistProfileService,
            /* infrastructure services */
            patientAccess_service_1.PatientAccessService,
            profileCompletion_service_1.ProfileCompletionService,
            profileEvents_service_1.ProfileEventsService,
            userSettings_service_1.UserPreferencesService,
            pharmacistContext_service_1.PharmacistContextService,
            /* listeners */
            profileAudit_listener_1.ProfileAuditListener,
        ],
        exports: [
            patientProfile_service_1.PatientProfileService,
            caregiver_service_1.CaregiverService,
            pharmacistProfile_service_1.PharmacistProfileService,
            patientAccess_service_1.PatientAccessService,
            profileEvents_service_1.ProfileEventsService,
            userSettings_service_1.UserPreferencesService,
            pharmacistContext_service_1.PharmacistContextService,
        ],
    })
], UserProfileModule);
