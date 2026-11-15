import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ClinicalRecordService } from './services/clinical-record.service';
import { CommunicationService } from './services/communication.service';
import { CallSessionService } from './services/call-session.service';
import { ContinuityService } from './services/continuity.service';
import { SessionLifecycleService } from './services/session-lifecycle.service';
import { AttachmentService } from './services/attachment.service';
import { NoShowDelayService } from './services/no-show-delay.service';
import {
  CreateCallSessionDto,
  CreateCarePlanDto,
  CreateClinicalFindingDto,
  CreateClinicalRecordDto,
  CreateFollowUpDto,
  CreateReferralDto,
  SendMessageDto,
  UpdateClinicalRecordDto,
} from './dto/consultation.dto';

/**
 * Phase 5 — Consultation Lifecycle & Communication controller.
 *
 * All endpoints are backend-authoritative. APP/PANEL are consumers only.
 */
@Controller('consultation')
export class ConsultationController {
  constructor(
    private readonly clinicalRecords: ClinicalRecordService,
    private readonly communication: CommunicationService,
    private readonly calls: CallSessionService,
    private readonly continuity: ContinuityService,
    private readonly sessions: SessionLifecycleService,
    private readonly attachments: AttachmentService,
    private readonly noShowDelay: NoShowDelayService,
  ) {}

  // ── Clinical Records ─────────────────────────────────────────────────

  @Post('clinical-records')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createClinicalRecord(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateClinicalRecordDto,
  ) {
    return this.clinicalRecords.createDraft({
      serviceCaseId: dto.service_case_id,
      careRequestId: dto.care_request_id,
      careAssignmentId: dto.care_assignment_id,
      authorUserId: user.user_id,
      authorRole: user.role,
      fields: dto as unknown as Record<string, unknown>,
    });
  }

  @Get('clinical-records/:recordId')
  @Roles('doctor', 'pharmacist', 'patient', 'admin', 'super_admin')
  async getClinicalRecord(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.clinicalRecords.getById(recordId, user.user_id, user.role);
  }

  @Get('clinical-records/:recordId/versions')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  async listClinicalRecordVersions(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.clinicalRecords.listVersions(recordId, user.user_id, user.role);
  }

  @Post('clinical-records/:recordId/update')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async updateClinicalRecord(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: UpdateClinicalRecordDto,
  ) {
    return this.clinicalRecords.updateDraft({
      recordId,
      authorUserId: user.user_id,
      fields: dto as unknown as Record<string, unknown>,
    });
  }

  @Post('clinical-records/:recordId/finalize')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async finalizeClinicalRecord(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.clinicalRecords.finalize({
      recordId,
      authorUserId: user.user_id,
    });
  }

  @Post('clinical-records/:recordId/amend')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async amendClinicalRecord(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: UpdateClinicalRecordDto,
  ) {
    return this.clinicalRecords.amend({
      recordId,
      authorUserId: user.user_id,
      fields: dto as unknown as Record<string, unknown>,
    });
  }

  // ── Clinical Findings ────────────────────────────────────────────────

  @Post('clinical-records/:recordId/findings')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createFinding(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: CreateClinicalFindingDto,
  ) {
    return this.clinicalRecords.createFinding({
      recordId,
      authorUserId: user.user_id,
      findingType: dto.finding_type,
      description: dto.description,
      source: dto.source,
    });
  }

  @Get('clinical-records/:recordId/findings')
  @Roles('doctor', 'pharmacist', 'patient', 'admin', 'super_admin')
  async listFindings(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.clinicalRecords.listFindings(recordId, user.user_id, user.role);
  }

  // ── Care Plans ───────────────────────────────────────────────────────

  @Post('clinical-records/:recordId/care-plans')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async createCarePlanItem(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: CreateCarePlanDto,
  ) {
    return this.clinicalRecords.createCarePlanItem({
      recordId,
      authorUserId: user.user_id,
      itemType: dto.item_type,
      description: dto.description,
    });
  }

  @Get('clinical-records/:recordId/care-plans')
  @Roles('doctor', 'pharmacist', 'patient', 'admin', 'super_admin')
  async listCarePlanItems(
    @AuthUser() user: AuthenticatedUser,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.clinicalRecords.listCarePlanItems(
      recordId,
      user.user_id,
      user.role,
    );
  }

  // ── Communication ────────────────────────────────────────────────────

  @Post('conversations/:conversationId/messages')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async sendMessage(
    @AuthUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.communication.sendMessage({
      conversationId,
      senderUserId: user.user_id,
      senderRole: user.role,
      content: dto.content,
      dedupeKey: dto.dedupe_key,
      messageType: dto.message_type,
    });
  }

  @Get('conversations/:conversationId/messages')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async listMessages(
    @AuthUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.communication.listMessages({
      conversationId,
      requesterUserId: user.user_id,
      requesterRole: user.role,
    });
  }

  @Post('conversations/:conversationId/close')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async closeConversation(
    @AuthUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() body: { reason: string },
  ) {
    return this.communication.closeConversation({
      conversationId,
      reason: body.reason,
      actorUserId: user.user_id,
    });
  }

  @Post('messages/:messageId/delivered')
  @Roles('patient', 'doctor', 'pharmacist')
  async markDelivered(
    @AuthUser() user: AuthenticatedUser,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() body: { conversation_id: string },
  ) {
    return this.communication.markDelivered({
      messageId,
      conversationId: body.conversation_id,
      actorUserId: user.user_id,
    });
  }

  @Post('messages/:messageId/read')
  @Roles('patient', 'doctor', 'pharmacist')
  async markRead(
    @AuthUser() user: AuthenticatedUser,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    return this.communication.markRead({
      messageId,
      readerUserId: user.user_id,
    });
  }

  // ── Call Sessions ────────────────────────────────────────────────────

  @Post('calls')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async createCall(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateCallSessionDto,
  ) {
    return this.calls.create({
      serviceCaseId: dto.service_case_id,
      careRequestId: dto.care_request_id,
      careAssignmentId: dto.care_assignment_id,
      initiatorUserId: user.user_id,
      callType: dto.call_type as 'AUDIO' | 'VIDEO',
    });
  }

  @Post('calls/:callId/transition')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async transitionCall(
    @AuthUser() user: AuthenticatedUser,
    @Param('callId', ParseUUIDPipe) callId: string,
    @Body() body: { to: string; failure_reason?: string },
  ) {
    return this.calls.transition({
      callId,
      to: body.to,
      actorUserId: user.user_id,
      failureReason: body.failure_reason,
    });
  }

  // ── Referrals ────────────────────────────────────────────────────────

  @Post('referrals')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async createReferral(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateReferralDto,
  ) {
    return this.continuity.createReferral({
      caseId: dto.case_id,
      actorUserId: user.user_id,
      targetDomain: dto.target_domain,
      targetProviderUserId: dto.target_provider_user_id,
      priority: dto.priority,
      summary: dto.summary,
      requiredDocuments: dto.required_documents,
    });
  }

  @Post('referrals/:referralId/transition')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async transitionReferral(
    @AuthUser() user: AuthenticatedUser,
    @Param('referralId', ParseUUIDPipe) referralId: string,
    @Body() body: { to: string; consent_id?: string },
  ) {
    return this.continuity.transitionReferral({
      referralId,
      to: body.to,
      actorUserId: user.user_id,
      consentId: body.consent_id,
    });
  }

  // ── Follow-ups ───────────────────────────────────────────────────────

  @Post('follow-ups')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async createFollowUp(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreateFollowUpDto,
  ) {
    return this.continuity.createFollowUp({
      serviceCaseId: dto.service_case_id,
      careRequestId: dto.care_request_id,
      clinicalRecordId: dto.clinical_record_id,
      createdBy: user.user_id,
      followUpType: dto.follow_up_type,
      scheduledFor: dto.scheduled_for,
      notes: dto.notes,
    });
  }

  @Post('follow-ups/:followUpId/transition')
  @Roles('doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async transitionFollowUp(
    @AuthUser() user: AuthenticatedUser,
    @Param('followUpId', ParseUUIDPipe) followUpId: string,
    @Body() body: { to: string },
  ) {
    return this.continuity.transitionFollowUp({
      followUpId,
      to: body.to,
      actorUserId: user.user_id,
    });
  }

  // ── Consent ──────────────────────────────────────────────────────────

  @Post('consents')
  @Roles('patient')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async createConsent(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      case_id: string;
      purpose: string;
      recipient_user_id?: string;
      expires_at?: string;
    },
  ) {
    return this.continuity.createConsent({
      caseId: body.case_id,
      patientUserId: user.user_id,
      purpose: body.purpose,
      recipientUserId: body.recipient_user_id,
      expiresAt: body.expires_at,
    });
  }

  @Post('consents/:consentId/revoke')
  @Roles('patient')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async revokeConsent(
    @AuthUser() user: AuthenticatedUser,
    @Param('consentId', ParseUUIDPipe) consentId: string,
  ) {
    return this.continuity.revokeConsent({
      consentId,
      patientUserId: user.user_id,
    });
  }

  // ── Session Lifecycle ────────────────────────────────────────────────

  @Post('sessions/:serviceCaseId/start')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async startSession(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
  ) {
    return this.sessions.startSession({
      serviceCaseId,
      actorUserId: user.user_id,
    });
  }

  @Post('sessions/:serviceCaseId/end')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async endSession(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
    @Body() body: { reason?: string },
  ) {
    return this.sessions.endSession({
      serviceCaseId,
      actorUserId: user.user_id,
      reason: body.reason,
    });
  }

  @Get('sessions/:serviceCaseId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async getSession(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
  ) {
    return this.sessions.getSession(serviceCaseId, user.user_id, user.role);
  }

  // ── Attachments ──────────────────────────────────────────────────────

  @Post('attachments/upload')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async uploadAttachment(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      case_id: string;
      message_id?: string;
      file_name: string;
      declared_mime_type: string;
      size_bytes: number;
      file_content_base64: string;
      dedupe_key?: string;
    },
  ) {
    const buffer = Buffer.from(body.file_content_base64, 'base64');
    return this.attachments.upload({
      caseId: body.case_id,
      ownerUserId: user.user_id,
      messageId: body.message_id,
      fileName: body.file_name,
      declaredMimeType: body.declared_mime_type,
      sizeBytes: body.size_bytes,
      fileBuffer: buffer,
      dedupeKey: body.dedupe_key,
    });
  }

  @Get('attachments/:attachmentId/signed-url')
  @Roles('patient', 'doctor', 'pharmacist')
  async getSignedUrl(
    @AuthUser() user: AuthenticatedUser,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.attachments.generateSignedUrl({
      attachmentId,
      requesterUserId: user.user_id,
    });
  }

  @Get('attachments/case/:caseId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async listAttachments(
    @AuthUser() user: AuthenticatedUser,
    @Param('caseId', ParseUUIDPipe) caseId: string,
  ) {
    return this.attachments.listForCase(caseId, user.user_id, user.role);
  }

  /**
   * Download endpoint for signed URLs. Validates the HMAC signature,
   * expiry, and clean scan state. Byte delivery requires a storage
   * provider (external dependency); this returns the storage reference
   * for the foundation scope.
   */
  @Get('attachments/:attachmentId/download')
  @Roles('patient', 'doctor', 'pharmacist')
  async downloadAttachment(
    @AuthUser() user: AuthenticatedUser,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Query('sig') sig: string,
    @Query('exp') exp: string,
  ) {
    return this.attachments.download({
      attachmentId,
      requesterUserId: user.user_id,
      signature: sig,
      expiresAt: Number(exp),
    });
  }

  // ── No-show, Delay & Recovery ────────────────────────────────────────

  @Post('sessions/:serviceCaseId/attendance')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async recordAttendance(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
    @Body()
    body: {
      patient_present: boolean;
      provider_present: boolean;
      evidence?: string;
    },
  ) {
    return this.noShowDelay.recordAttendance({
      serviceCaseId,
      actorUserId: user.user_id,
      patientPresent: body.patient_present,
      providerPresent: body.provider_present,
      evidence: body.evidence,
    });
  }

  @Post('sessions/:serviceCaseId/delay')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async recordDelay(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
    @Body()
    body: {
      delayed_by: 'patient' | 'provider';
      delay_minutes: number;
      reason?: string;
    },
  ) {
    return this.noShowDelay.recordDelay({
      serviceCaseId,
      actorUserId: user.user_id,
      delayedBy: body.delayed_by,
      delayMinutes: body.delay_minutes,
      reason: body.reason,
    });
  }

  @Post('sessions/:serviceCaseId/interruption')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async recordInterruption(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
    @Body() body: { call_id?: string; reason?: string },
  ) {
    return this.noShowDelay.recordInterruption({
      serviceCaseId,
      actorUserId: user.user_id,
      callId: body.call_id,
      reason: body.reason,
    });
  }

  @Post('sessions/:serviceCaseId/recovery')
  @Roles('patient', 'doctor', 'pharmacist')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async recordRecovery(
    @AuthUser() user: AuthenticatedUser,
    @Param('serviceCaseId', ParseUUIDPipe) serviceCaseId: string,
    @Body() body: { call_id?: string },
  ) {
    return this.noShowDelay.recordRecovery({
      serviceCaseId,
      actorUserId: user.user_id,
      callId: body.call_id,
    });
  }

  // ── Care Journey ─────────────────────────────────────────────────────

  @Get('journeys/:patientUserId')
  @Roles('patient', 'doctor', 'pharmacist', 'admin', 'super_admin')
  async getJourney(
    @AuthUser() user: AuthenticatedUser,
    @Param('patientUserId', ParseUUIDPipe) patientUserId: string,
  ) {
    return this.continuity.getJourney(patientUserId, user.user_id, user.role);
  }

  @Post('journeys')
  @Roles('doctor', 'pharmacist', 'admin', 'super_admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async createJourney(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      patient_user_id: string;
      care_request_id?: string;
      service_case_id?: string;
      journey_type?: string;
      summary?: Record<string, unknown>;
    },
  ) {
    return this.continuity.createJourney({
      patientUserId: body.patient_user_id,
      actorUserId: user.user_id,
      careRequestId: body.care_request_id,
      serviceCaseId: body.service_case_id,
      journeyType: body.journey_type,
      summary: body.summary,
    });
  }
}
