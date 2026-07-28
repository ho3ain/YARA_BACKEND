import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

// controllers
import { PatientPrescriptionController } from './controllers/PatientPrescription.controller';
import { PharmacistPrescriptionController } from './controllers/pharmacistPrescription.controller';
import { PharmacistRefillController } from './controllers/pharmacistRefill.controller';

// services
import { PatientPrescriptionService } from './services/patientPrescription.service';
import { PrescriptionManagementService } from './services/prescriptionManagement.service';
import { RefillDetectionService } from './services/refillDetection.service';
import { RefillManagementService } from './services/refillManagement.service';

// entities
import { Prescription } from '../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../entities/prescription/prescription-item.entity';
import { MedicationCatalog } from '../../entities/medication/medication-catalog.entity';
import { MedicationCategory } from 'src/entities/medication/medication-category.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { MedicationInventory } from '../../entities/medication/medication-inventory.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { Medication } from '../../entities/medication/medication.entity';

// modules
import { UserProfileModule } from '../userProfile/userProfile.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Prescription,
      PrescriptionItem,
      MedicationCatalog,
      MedicationCategory,
      PatientMedication,
      MedicationPlan,
      MedicationInventory,
      RefillRequest,
      Medication,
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
    PatientPrescriptionService,
    RefillDetectionService,
    RefillManagementService,
  ],
  exports: [
    PrescriptionManagementService,
    PatientPrescriptionService,
    RefillDetectionService,
    RefillManagementService,
  ],
})
export class PrescriptionModule {}
