"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PharmacyModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const pharmacy_controller_1 = require("./controllers/pharmacy.controller");
const pharmacy_branch_controller_1 = require("./controllers/pharmacy-branch.controller");
const pharmacy_prescription_controller_1 = require("./controllers/pharmacy-prescription.controller");
const pharmacyManagement_service_1 = require("./services/pharmacyManagement.service");
const pharmacyBranch_service_1 = require("./services/pharmacyBranch.service");
const pharmacyPrescription_service_1 = require("./services/pharmacyPrescription.service");
const prescriptionStatus_service_1 = require("./services/prescriptionStatus.service");
const pharmacy_entity_1 = require("../../entities/pharmacy/pharmacy.entity");
const pharmacy_branch_entity_1 = require("../../entities/pharmacy/pharmacy-branch.entity");
const pharmacy_inventory_entity_1 = require("../../entities/pharmacy/pharmacy-inventory.entity");
const prescription_entity_1 = require("../../entities/prescription/prescription.entity");
const prescription_item_entity_1 = require("../../entities/prescription/prescription-item.entity");
const medication_entity_1 = require("../../entities/medication/medication.entity");
const pharmacist_entity_1 = require("../../entities/user-profiles/pharmacist.entity");
const prescription_module_1 = require("../prescription/prescription.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
let PharmacyModule = class PharmacyModule {
};
exports.PharmacyModule = PharmacyModule;
exports.PharmacyModule = PharmacyModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                pharmacy_entity_1.Pharmacy,
                pharmacy_branch_entity_1.PharmacyBranch,
                pharmacy_inventory_entity_1.PharmacyInventory,
                prescription_entity_1.Prescription,
                prescription_item_entity_1.PrescriptionItem,
                medication_entity_1.Medication,
                pharmacist_entity_1.Pharmacist,
            ]),
            prescription_module_1.PrescriptionModule,
            userProfile_module_1.UserProfileModule,
        ],
        controllers: [
            pharmacy_controller_1.PharmacyController,
            pharmacy_branch_controller_1.PharmacyBranchController,
            pharmacy_prescription_controller_1.PharmacyPrescriptionController,
        ],
        providers: [
            pharmacyManagement_service_1.PharmacyManagementService,
            pharmacyBranch_service_1.PharmacyBranchService,
            pharmacyPrescription_service_1.PharmacyPrescriptionService,
            prescriptionStatus_service_1.PrescriptionStatusService,
        ],
        exports: [
            pharmacyManagement_service_1.PharmacyManagementService,
            pharmacyBranch_service_1.PharmacyBranchService,
            pharmacyPrescription_service_1.PharmacyPrescriptionService,
        ],
    })
], PharmacyModule);
