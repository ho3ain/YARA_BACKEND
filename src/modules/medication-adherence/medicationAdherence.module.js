"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationAdherenceModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const medication_adherence_entity_1 = require("../../entities/medication/medication-adherence.entity");
const medication_plan_entity_1 = require("../../entities/medication/medication-plan.entity");
const medication_intake_log_entity_1 = require("../../entities/medication/medication-intake-log.entity");
const patient_medication_entity_1 = require("../../entities/medication/patient-medication.entity");
const medicationAdherence_service_1 = require("./services/medicationAdherence.service");
const medicationAdherenceAnalytics_service_1 = require("./services/medicationAdherenceAnalytics.service");
const medicationAdherenceQuery_service_1 = require("./services/medicationAdherenceQuery.service");
const medicationAdherenceScheduler_service_1 = require("./services/medicationAdherenceScheduler.service");
const medicationOccurrenceReconciliation_service_1 = require("./services/medicationOccurrenceReconciliation.service");
const medicationAdherenceAccess_service_1 = require("./services/medicationAdherenceAccess.service");
const userProfile_module_1 = require("../userProfile/userProfile.module");
const medicationAdherence_controller_1 = require("./controllers/medicationAdherence.controller");
let MedicationAdherenceModule = class MedicationAdherenceModule {
};
exports.MedicationAdherenceModule = MedicationAdherenceModule;
exports.MedicationAdherenceModule = MedicationAdherenceModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                medication_adherence_entity_1.MedicationAdherence,
                medication_plan_entity_1.MedicationPlan,
                medication_intake_log_entity_1.MedicationIntakeLog,
                patient_medication_entity_1.PatientMedication,
            ]),
            userProfile_module_1.UserProfileModule,
        ],
        controllers: [medicationAdherence_controller_1.MedicationAdherenceController],
        providers: [
            medicationAdherence_service_1.MedicationAdherenceSyncService,
            medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService,
            medicationAdherenceQuery_service_1.MedicationAdherenceQueryService,
            medicationAdherenceScheduler_service_1.MedicationAdherenceSchedulerService,
            medicationOccurrenceReconciliation_service_1.MedicationOccurrenceReconciliationService,
            medicationAdherenceAccess_service_1.MedicationAdherenceAccessService,
        ],
        exports: [
            medicationAdherence_service_1.MedicationAdherenceSyncService,
            medicationAdherenceAnalytics_service_1.MedicationAdherenceAnalyticsService,
            medicationOccurrenceReconciliation_service_1.MedicationOccurrenceReconciliationService,
        ],
    })
], MedicationAdherenceModule);
