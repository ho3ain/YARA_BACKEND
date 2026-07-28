import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

// controllers
import { PharmacyController } from './controllers/pharmacy.controller';
import { PharmacyBranchController } from './controllers/pharmacy-branch.controller';
import { PharmacyPrescriptionController } from './controllers/pharmacy-prescription.controller';

// services
import { PharmacyManagementService } from './services/pharmacyManagement.service';
import { PharmacyBranchService } from './services/pharmacyBranch.service';
import { PharmacyPrescriptionService } from './services/pharmacyPrescription.service';
import { PrescriptionStatusService } from './services/prescriptionStatus.service';

// entities
import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';
import { PharmacyBranch } from '../../entities/pharmacy/pharmacy-branch.entity';
import { Prescription } from '../../entities/prescription/prescription.entity';
import { Medication } from '../../entities/medication/medication.entity';
import { PrescriptionItem } from '../../entities/prescription/prescription-item.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Pharmacy,
      PharmacyBranch,
      Prescription,
      Medication,
      PrescriptionItem,
    ]),
  ],
  controllers: [
    PharmacyController,
    PharmacyBranchController,
    PharmacyPrescriptionController,
  ],
  providers: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
    PrescriptionStatusService,
  ],
  exports: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
  ],
})
export class PharmacyModule {}
