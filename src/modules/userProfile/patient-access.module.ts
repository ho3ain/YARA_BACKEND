import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../entities/user-profiles/caregiver.entity';
import { Connection } from '../connection/entities/connection.entity';
import { RelationshipConsent } from '../consents/entities/relationship-consent.entity';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AuditModule } from '../audit/audit.module';
import { PatientAccessService } from './services/patientAccess.service';

/** Small shared authorization module; avoids the Notification → Organization cycle. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Patient,
      Caregiver,
      Connection,
      RelationshipConsent,
    ]),
    AuthorizationModule,
    AuditModule,
  ],
  providers: [PatientAccessService],
  exports: [PatientAccessService],
})
export class PatientAccessModule {}
