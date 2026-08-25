"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PrescriptionModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const PatientPrescription_controller_1 = require("./controllers/PatientPrescription.controller");
const pharmacistPrescription_controller_1 = require("./controllers/pharmacistPrescription.controller");
const pharmacistRefill_controller_1 = require("./controllers/pharmacistRefill.controller");
const patientPrescription_service_1 = require("./services/patientPrescription.service");
const prescriptionManagement_service_1 = require("./services/prescriptionManagement.service");
const prescriptionStateMachine_service_1 = require("./services/prescriptionStateMachine.service");
const refillDetection_service_1 = require("./services/refillDetection.service");
const refillManagement_service_1 = require("./services/refillManagement.service");
const pharmacistContext_service_1 = require("./services/pharmacistContext.service");
const prescription_entity_1 = require("../../entities/prescription/prescription.entity");
const prescription_item_entity_1 = require("../../entities/prescription/prescription-item.entity");
const patient_medication_entity_1 = require("../../entities/medication/patient-medication.entity");
const medication_inventory_entity_1 = require("../../entities/medication/medication-inventory.entity");
const medication_plan_entity_1 = require("../../entities/medication/medication-plan.entity");
const refill_request_entity_1 = require("../../entities/medication/refill-request.entity");
const medication_entity_1 = require("../../entities/medication/medication.entity");
const pharmacist_entity_1 = require("../../entities/user-profiles/pharmacist.entity");
const pharmacy_entity_1 = require("../../entities/pharmacy/pharmacy.entity");
const userProfile_module_1 = require("../userProfile/userProfile.module");
let PrescriptionModule = class PrescriptionModule {
};
exports.PrescriptionModule = PrescriptionModule;
exports.PrescriptionModule = PrescriptionModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                prescription_entity_1.Prescription,
                prescription_item_entity_1.PrescriptionItem,
                patient_medication_entity_1.PatientMedication,
                medication_plan_entity_1.MedicationPlan,
                medication_inventory_entity_1.MedicationInventory,
                refill_request_entity_1.RefillRequest,
                medication_entity_1.Medication,
                pharmacist_entity_1.Pharmacist,
                pharmacy_entity_1.Pharmacy,
            ]),
            userProfile_module_1.UserProfileModule,
        ],
        controllers: [
            PatientPrescription_controller_1.PatientPrescriptionController,
            pharmacistPrescription_controller_1.PharmacistPrescriptionController,
            pharmacistRefill_controller_1.PharmacistRefillController,
        ],
        providers: [
            prescriptionManagement_service_1.PrescriptionManagementService,
            prescriptionStateMachine_service_1.PrescriptionStateMachineService,
            patientPrescription_service_1.PatientPrescriptionService,
            refillDetection_service_1.RefillDetectionService,
            refillManagement_service_1.RefillManagementService,
            pharmacistContext_service_1.PharmacistContextService,
        ],
        exports: [
            prescriptionManagement_service_1.PrescriptionManagementService,
            prescriptionStateMachine_service_1.PrescriptionStateMachineService,
            patientPrescription_service_1.PatientPrescriptionService,
            refillDetection_service_1.RefillDetectionService,
            refillManagement_service_1.RefillManagementService,
            pharmacistContext_service_1.PharmacistContextService,
        ],
    })
], PrescriptionModule);
