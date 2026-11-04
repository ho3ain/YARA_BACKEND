import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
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
import { AuditModule } from '../audit/audit.module';
import { OrganizationModule } from '../organization/organization.module';
import { ConnectionModule } from '../connection/connection.module';
import { NotificationModule } from '../notification/notification.module';
import { PharmacyStaffController } from './controllers/pharmacy-staff.controller';
import { PharmacyDashboardController } from './controllers/pharmacy-dashboard.controller';
import { PharmacyConnectionsController } from './controllers/pharmacy-connections.controller';
import { PharmacyDashboardService } from './services/pharmacyDashboard.service';
import { PharmacyStaffService } from './services/pharmacyStaff.service';
import { OrganizationStaffInvite } from '../../entities/organization/organization-staff-invite.entity';
import { Organization } from '../../entities/organization/organization.entity';
import { User } from '../../entities/auth/user.entity';
import { PharmacyCustomerController } from './controllers/pharmacy-customer.controller';
import { PharmacyCustomerService } from './services/pharmacyCustomer.service';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { AdminPharmaciesController } from './controllers/admin-pharmacies.controller';
import { AdminPharmaciesService } from './services/admin-pharmacies.service';
import { PrescriptionModule } from '../prescription/prescription.module';
import { MedicationModule } from '../medication/medication.module';
import { PharmacyConnectionQueryModule } from '../connection/pharmacy-connection-query.module';
import { PharmacyMedicationInteractionsController } from './controllers/pharmacy-medication-interactions.controller';
import { UserProfileModule } from '../userProfile/userProfile.module';

@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      Pharmacy,
      PharmacyBranch,
      PharmacyInventory,
      Prescription,
      PrescriptionItem,
      Medication,
      Pharmacist,
      RefillRequest,
      Patient,
      OrganizationStaffInvite,
      User,
      Organization,
    ]),
    PrescriptionModule,
    UserProfileModule,
    AuthModule,
    AuditModule,
    OrganizationModule,
    ConnectionModule,
    NotificationModule,
    // Phase-2: reuse the ONE interaction engine (DrugInteractionService) for
    // the connection-gated pharmacy pre-check — no parallel implementation.
    MedicationModule,
    PharmacyConnectionQueryModule,
  ],
  controllers: [
    PharmacyController,
    PharmacyBranchController,
    PharmacyPrescriptionController,
    AdminPharmaciesController,
    PharmacyCustomerController,
    PharmacyStaffController,
    PharmacyDashboardController,
    PharmacyConnectionsController,
    PharmacyMedicationInteractionsController,
  ],
  providers: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
    PrescriptionStatusService,
    AdminPharmaciesService,
    PharmacyCustomerService,
    PharmacyStaffService,
    PharmacyDashboardService,
  ],
  exports: [
    PharmacyManagementService,
    PharmacyBranchService,
    PharmacyPrescriptionService,
  ],
})
export class PharmacyModule {}
