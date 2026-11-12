import { SecurityModule } from '../security/security.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrganizationModule } from '../organization/organization.module';

/* controllers */
import { CaregiverProfileController } from './controllers/caregiverProfile.controller';
import { PatientProfileController } from './controllers/patientProfile.controller';
import { PharmacistProfileController } from './controllers/pharmacistProfile.controller';
import { DoctorProfileController } from './controllers/doctorProfile.controller';
import { AdminDoctorsController } from './controllers/admin-doctors.controller';
import { AdminDoctorsService } from './services/admin-doctors.service';

/* services */
import { CaregiverService } from './services/caregiver.service';
import { PatientProfileService } from './services/patientProfile.service';
import { PharmacistProfileService } from './services/pharmacistProfile.service';
import { DoctorProfileService } from './services/doctorProfile.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PatientAccessModule } from './patient-access.module';
import { ProfileCompletionService } from './services/profileCompletion.service';
import { ProfileEventsService } from './services/profileEvents.service';
import { UserPreferencesService } from './services/userSettings.service';

/* listeners */
import { ProfileAuditListener } from './listeners/profileAudit.listener';

/* entities */
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Connection } from '../connection/entities/connection.entity';
import { RelationshipConsent } from '../consents/entities/relationship-consent.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { PatientCaregiver } from '../../entities/user-profiles/patient-caregiver.entity';
import { CaregiverInvite } from '../../entities/user-profiles/caregiver-invite.entity';
import { PatientCaregiverAuditLog } from '../../entities/user-profiles/patient-caregiver-audit-logs.entity';
import { NotificationPreferences } from '../../entities/notification/notification-preferences.entity';
import { Pharmacist } from 'src/entities/user-profiles/pharmacist.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { User } from '../../entities/auth/user.entity';
import { PharmacistContextService } from '../prescription/services/pharmacistContext.service';

@Module({
  imports: [
    SecurityModule,
    OrganizationModule,
    PatientAccessModule,
    AuthModule,
    AuthorizationModule,
    TypeOrmModule.forFeature([
      Patient,
      Connection,
      RelationshipConsent,
      Caregiver,
      PatientCaregiver,
      CaregiverInvite,
      PatientCaregiverAuditLog,
      NotificationPreferences,
      Pharmacist,
      Doctor,
      User,
    ]),
    AuditModule,
  ],

  controllers: [
    CaregiverProfileController,
    PatientProfileController,
    PharmacistProfileController,
    DoctorProfileController,
    AdminDoctorsController,
  ],

  providers: [
    /* core services */
    PatientProfileService,
    CaregiverService,
    PharmacistProfileService,
    DoctorProfileService,
    AdminDoctorsService,

    /* infrastructure services */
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
    DoctorProfileService,
    AdminDoctorsService,
    PatientAccessModule,
    ProfileEventsService,
    UserPreferencesService,
    PharmacistContextService,
  ],
})
export class UserProfileModule {}
