import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationModule } from '../notification/notification.module';
import { SecurityModule } from '../security/security.module';
import { ServiceCaseModule } from '../service-case/service-case.module';
import { ServiceCase } from '../service-case/entities/service-case.entity';
import { Patient } from '../../entities/user-profiles/patient.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { MedicationIntakeLog } from '../../entities/medication/medication-intake-log.entity';
import { MedicationAdherence } from '../../entities/medication/medication-adherence.entity';
import { Prescription } from '../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../entities/prescription/prescription-item.entity';
import { HealthObservation } from '../health-connection/entities/health-observation.entity';
import { IntakeAnswer } from '../intake/entities/intake.entities';
import { DATA_SHARING_ENTITIES } from './entities/data-sharing.entities';
import { DataSharingService } from './services/data-sharing.service';
import {
  AdminDataSharingController,
  CaseDataSharingController,
  PatientDataSharingController,
} from './controllers/data-sharing.controller';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    SecurityModule,
    NotificationModule,
    ServiceCaseModule,
    TypeOrmModule.forFeature([
      ...DATA_SHARING_ENTITIES,
      ServiceCase,
      Patient,
      PatientMedication,
      MedicationPlan,
      MedicationIntakeLog,
      MedicationAdherence,
      Prescription,
      PrescriptionItem,
      HealthObservation,
      IntakeAnswer,
    ]),
  ],
  controllers: [
    CaseDataSharingController,
    PatientDataSharingController,
    AdminDataSharingController,
  ],
  providers: [DataSharingService],
  exports: [DataSharingService],
})
export class DataSharingModule {}
