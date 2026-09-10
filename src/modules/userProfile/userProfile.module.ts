import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrganizationModule } from '../organization/organization.module';

/* controllers */
import { CaregiverProfileController } from './controllers/caregiverProfile.controller';
import { PatientProfileController } from './controllers/patientProfile.controller';
import { PharmacistProfileController } from './controllers/pharmacistProfile.controller';

/* services */
import { CaregiverService } from './services/caregiver.service';
import { PatientProfileService } from './services/patientProfile.service';
import { PharmacistProfileService } from './services/pharmacistProfile.service';
import { PatientAccessService } from './services/patientAccess.service';
import { ProfileCompletionService } from './services/profileCompletion.service';
import { ProfileEventsService } from './services/profileEvents.service';
import { UserPreferencesService } from './services/userSettings.service';

/* listeners */
import { ProfileAuditListener } from './listeners/profileAudit.listener';

/* entities */
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { PatientCaregiver } from '../../entities/user-profiles/patient-caregiver.entity';
import { CaregiverInvite } from '../../entities/user-profiles/caregiver-invite.entity';
import { PatientCaregiverAuditLog } from '../../entities/user-profiles/patient-caregiver-audit-logs.entity';
import { UserProfileNotificationPreferences } from '../../entities/user-profiles/notification-preferences.entity';
import { Pharmacist } from 'src/entities/user-profiles/pharmacist.entity';
import { PharmacistContextService } from '../prescription/services/pharmacistContext.service';

@Module({
  imports: [
    OrganizationModule,
    TypeOrmModule.forFeature([
      Patient,
      Caregiver,
      PatientCaregiver,
      CaregiverInvite,
      PatientCaregiverAuditLog,
      UserProfileNotificationPreferences,
      Pharmacist,
    ]),
  ],

  controllers: [
    CaregiverProfileController,
    PatientProfileController,
    PharmacistProfileController,
  ],

  providers: [
    /* core services */
    PatientProfileService,
    CaregiverService,
    PharmacistProfileService,

    /* infrastructure services */
    PatientAccessService,
    ProfileCompletionService,
    ProfileEventsService,
    UserPreferencesService,

    PharmacistContextService,

    /* listeners */
    ProfileAuditListener,
  ],

  exports: [
    // Consumed across module boundaries: the content platform's audience subject
    // assembler asks this service for the same completion score the profile API
    // shows. A provider that is not exported is invisible to the importing module,
    // which fails the whole application at boot rather than at the call site.
    ProfileCompletionService,
    PatientProfileService,
    CaregiverService,
    PharmacistProfileService,
    PatientAccessService,
    ProfileEventsService,
    UserPreferencesService,
    PharmacistContextService,
  ],
})
export class UserProfileModule {}
