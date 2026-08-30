import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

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
