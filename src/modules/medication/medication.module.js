"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MedicationModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
// Controllers
const medicationCatalog_controller_1 = require("./controllers/medicationCatalog.controller");
const patientMedication_controller_1 = require("./controllers/patientMedication.controller");
const medicationPlan_controller_1 = require("./controllers/medicationPlan.controller");
const medicationInventory_controller_1 = require("./controllers/medicationInventory.controller");
const medicationIntake_controller_1 = require("./controllers/medicationIntake.controller");
const drugInteraction_controller_1 = require("./controllers/drugInteraction.controller");
const refillRequest_controller_1 = require("./controllers/refillRequest.controller");
const pharmacyMedication_controller_1 = require("./controllers/pharmacyMedication.controller");
const medicalCondition_controller_1 = require("./controllers/medicalCondition.controller");
// Services
const medicationCatalog_service_1 = require("./services/medicationCatalog.service");
const patientMedication_service_1 = require("./services/patientMedication.service");
const medicationPlan_service_1 = require("./services/medicationPlan.service");
const medicationInventory_service_1 = require("./services/medicationInventory.service");
const medicationIntake_service_1 = require("./services/medicationIntake.service");
const drugInteraction_service_1 = require("./services/drugInteraction.service");
const refillRequest_service_1 = require("./services/refillRequest.service");
const medicationStreak_service_1 = require("./services/medicationStreak.service");
const medicationDepletion_service_1 = require("./services/medicationDepletion.service");
const medicationRefillIntelligence_service_1 = require("./services/medicationRefillIntelligence.service");
const medicationRefillPolicy_service_1 = require("./services/medicationRefillPolicy.service");
const medicationAdherenceRisk_service_1 = require("./services/medicationAdherenceRisk.service");
const medicalCondition_service_1 = require("./services/medicalCondition.service");
// Entities
const medication_entity_1 = require("../../entities/medication/medication.entity");
const medication_category_entity_1 = require("../../entities/medication/medication-category.entity");
const patient_medication_entity_1 = require("../../entities/medication/patient-medication.entity");
const medication_plan_entity_1 = require("../../entities/medication/medication-plan.entity");
const medication_inventory_entity_1 = require("../../entities/medication/medication-inventory.entity");
const medication_intake_log_entity_1 = require("../../entities/medication/medication-intake-log.entity");
const medication_streak_entity_1 = require("../../entities/medication/medication-streak.entity");
const drug_interaction_entity_1 = require("../../entities/medication/drug-interaction.entity");
const refill_request_entity_1 = require("../../entities/medication/refill-request.entity");
const pharmacy_inventory_entity_1 = require("../../entities/pharmacy/pharmacy-inventory.entity");
const medical_condition_entity_1 = require("../../entities/medication/medical-condition.entity");
// External modules
const reminder_core_module_1 = require("../reminder-core/reminder-core.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
const medicationAdherence_module_1 = require("../medication-adherence/medicationAdherence.module");
let MedicationModule = class MedicationModule {
};
exports.MedicationModule = MedicationModule;
exports.MedicationModule = MedicationModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                medication_entity_1.Medication,
                medication_category_entity_1.MedicationCategory,
                patient_medication_entity_1.PatientMedication,
                medication_plan_entity_1.MedicationPlan,
                medication_inventory_entity_1.MedicationInventory,
                medication_intake_log_entity_1.MedicationIntakeLog,
                medication_streak_entity_1.MedicationStreak,
                drug_interaction_entity_1.DrugInteraction,
                refill_request_entity_1.RefillRequest,
                pharmacy_inventory_entity_1.PharmacyInventory,
                medical_condition_entity_1.MedicalCondition,
            ]),
            reminder_core_module_1.ReminderCoreModule,
            userProfile_module_1.UserProfileModule,
            medicationAdherence_module_1.MedicationAdherenceModule,
        ],
        controllers: [
            medicationCatalog_controller_1.MedicationCatalogController,
            patientMedication_controller_1.PatientMedicationController,
            medicationPlan_controller_1.MedicationPlanController,
            medicationInventory_controller_1.MedicationInventoryController,
            medicationIntake_controller_1.MedicationIntakeController,
            drugInteraction_controller_1.DrugInteractionController,
            refillRequest_controller_1.RefillRequestController,
            pharmacyMedication_controller_1.PharmacyMedicationController,
            medicalCondition_controller_1.MedicalConditionController,
        ],
        providers: [
            medicationCatalog_service_1.MedicationCatalogService,
            patientMedication_service_1.PatientMedicationService,
            medicationPlan_service_1.MedicationPlanService,
            medicationInventory_service_1.MedicationInventoryService,
            medicationIntake_service_1.MedicationIntakeService,
            medicationStreak_service_1.MedicationStreakService,
            medicationDepletion_service_1.MedicationDepletionService,
            medicationRefillPolicy_service_1.MedicationRefillPolicyService,
            medicationRefillIntelligence_service_1.MedicationRefillIntelligenceService,
            medicationAdherenceRisk_service_1.MedicationAdherenceRiskService,
            drugInteraction_service_1.DrugInteractionService,
            refillRequest_service_1.RefillRequestService,
            medicalCondition_service_1.MedicalConditionService,
        ],
        exports: [
            medicationCatalog_service_1.MedicationCatalogService,
            patientMedication_service_1.PatientMedicationService,
            medicationPlan_service_1.MedicationPlanService,
            medicationInventory_service_1.MedicationInventoryService,
            medicationIntake_service_1.MedicationIntakeService,
            medicationStreak_service_1.MedicationStreakService,
            medicationDepletion_service_1.MedicationDepletionService,
            medicationRefillPolicy_service_1.MedicationRefillPolicyService,
            medicationRefillIntelligence_service_1.MedicationRefillIntelligenceService,
            medicationAdherenceRisk_service_1.MedicationAdherenceRiskService,
            drugInteraction_service_1.DrugInteractionService,
            refillRequest_service_1.RefillRequestService,
            medicalCondition_service_1.MedicalConditionService,
        ],
    })
], MedicationModule);
