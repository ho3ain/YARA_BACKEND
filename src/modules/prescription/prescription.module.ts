import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrganizationModule } from '../organization/organization.module';

import { PatientPrescriptionController } from './controllers/PatientPrescription.controller';
import { PharmacistPrescriptionController } from './controllers/pharmacistPrescription.controller';
import { PharmacistRefillController } from './controllers/pharmacistRefill.controller';

import { PatientPrescriptionService } from './services/patientPrescription.service';
import { PrescriptionManagementService } from './services/prescriptionManagement.service';
import { PrescriptionStateMachineService } from './services/prescriptionStateMachine.service';
import { RefillDetectionService } from './services/refillDetection.service';
import { RefillManagementService } from './services/refillManagement.service';
import { PharmacistContextService } from './services/pharmacistContext.service';

import { Prescription } from '../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../entities/prescription/prescription-item.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { MedicationInventory } from '../../entities/medication/medication-inventory.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { Medication } from '../../entities/medication/medication.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';

import { UserProfileModule } from '../userProfile/userProfile.module';

@Module({
  imports: [
    OrganizationModule,
    TypeOrmModule.forFeature([
      Prescription,
      PrescriptionItem,
      PatientMedication,
      MedicationPlan,
      MedicationInventory,
      RefillRequest,
      Medication,
      Pharmacist,
      Pharmacy,
    ]),
    UserProfileModule,
  ],
  controllers: [
    PatientPrescriptionController,
    PharmacistPrescriptionController,
    PharmacistRefillController,
  ],
  providers: [
    PrescriptionManagementService,
    PrescriptionStateMachineService,
    PatientPrescriptionService,
    RefillDetectionService,
    RefillManagementService,
    PharmacistContextService,
  ],
  exports: [
    PrescriptionManagementService,
    PrescriptionStateMachineService,
    PatientPrescriptionService,
    RefillDetectionService,
    RefillManagementService,
    PharmacistContextService,
  ],
})
export class PrescriptionModule {}
