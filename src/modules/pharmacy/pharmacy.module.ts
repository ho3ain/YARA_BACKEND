import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PharmacyController } from './controllers/pharmacy.controller';
import { PharmacyBranchController } from './controllers/pharmacy-branch.controller';
import { PharmacyPrescriptionController } from './controllers/pharmacy-prescription.controller';

import { PharmacyManagementService } from './services/pharmacyManagement.service';
import { PharmacyBranchService } from './services/pharmacyBranch.service';
import { PharmacyPrescriptionService } from './services/pharmacyPrescription.service';
import { PrescriptionStatusService } from './services/prescriptionStatus.service';

import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';
import { PharmacyBranch } from '../../entities/pharmacy/pharmacy-branch.entity';
import { PharmacyInventory } from '../../entities/pharmacy/pharmacy-inventory.entity';
import { Prescription } from '../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../entities/prescription/prescription-item.entity';
import { Medication } from '../../entities/medication/medication.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';

import { AuthModule } from '../auth/auth.module';
import { AdminPharmaciesController } from './controllers/admin-pharmacies.controller';
import { AdminPharmaciesService } from './services/admin-pharmacies.service';
import { PrescriptionModule } from '../prescription/prescription.module';
import { UserProfileModule } from '../userProfile/userProfile.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Pharmacy,
      PharmacyBranch,
      PharmacyInventory,
      Prescription,
      PrescriptionItem,
      Medication,
      Pharmacist,
      RefillRequest,
    ]),
    PrescriptionModule,
    UserProfileModule,
    AuthModule,
  ],
  controllers: [
    PharmacyController,
    PharmacyBranchController,
    PharmacyPrescriptionController,
    AdminPharmaciesController,
  ],
  providers: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
    PrescriptionStatusService,
    AdminPharmaciesService,
  ],
  exports: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
  ],
})
export class PharmacyModule {}
