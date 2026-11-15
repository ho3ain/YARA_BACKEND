import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ConsultationController } from './consultation.controller';
import { ClinicalRecordService } from './services/clinical-record.service';
import { CommunicationService } from './services/communication.service';
import { CallSessionService } from './services/call-session.service';
import { ContinuityService } from './services/continuity.service';
import { ConsultationEventsService } from './services/consultation-events.service';
import { SessionLifecycleService } from './services/session-lifecycle.service';
import { AttachmentService } from './services/attachment.service';
import { NoShowDelayService } from './services/no-show-delay.service';
import { CallTokenService } from './services/rtc-adapter.interface';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { AuditModule } from '../audit/audit.module';
import { ServiceCaseModule } from '../service-case/service-case.module';

/**
 * Phase 5 — Consultation Lifecycle & Communication module.
 *
 * ServiceCase IS the CareSession — no parallel session entity.
 * ClinicalRecord is versioned and scoped (Doctor/Pharmacist).
 * CallSession is foundation only — no real RTC, no recording.
 * Events via CaseOutboxService. Audit via AuditService.
 * Encryption via EncryptionService.
 */
@Module({
  imports: [
    TypeOrmModule,
    AuthModule,
    SecurityModule,
    AuditModule,
    ServiceCaseModule,
  ],
  controllers: [ConsultationController],
  providers: [
    ClinicalRecordService,
    CommunicationService,
    CallSessionService,
    ContinuityService,
    ConsultationEventsService,
    SessionLifecycleService,
    AttachmentService,
    NoShowDelayService,
    CallTokenService,
  ],
  exports: [
    ClinicalRecordService,
    CommunicationService,
    CallSessionService,
    ContinuityService,
    ConsultationEventsService,
    SessionLifecycleService,
    AttachmentService,
    NoShowDelayService,
    CallTokenService,
  ],
})
export class ConsultationModule {}
