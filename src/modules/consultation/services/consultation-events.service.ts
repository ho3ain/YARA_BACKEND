import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';

import { CaseOutboxService } from '../../service-case/services/outbox.service';

/**
 * Phase 5 — Consultation event emitter.
 *
 * Emits the 15 product events from promptPhase5.txt §13.2 plus technical
 * events for message, file, call, consent, and referral.
 *
 * Event naming follows the existing dot-notation convention:
 *   CARE_REQUEST_CREATED → care_request.created
 *   MATCHING_STARTED → care_match.started
 *   PROVIDER_REQUEST_RECEIVED → care_match.offer.received
 *   PROVIDER_REQUESTED_INFORMATION → care_match.information_requested
 *   PROVIDER_ACCEPTED → care_match.offer.accepted
 *   PROVIDER_REJECTED → care_match.offer.rejected
 *   PATIENT_CONFIRMED_PROVIDER → care_assignment.patient_confirmed
 *   PAYMENT_COMPLETED → payment.completed
 *   BOOKING_CONFIRMED → booking.confirmed
 *   SESSION_STARTED → session.started
 *   SESSION_ENDED → session.ended
 *   PATIENT_SHARED_INFORMATION → patient.information_shared
 *   CONSULTATION_SUMMARY_RECORDED → clinical_record.finalized
 *   FOLLOW_UP_CREATED → follow_up.created
 *   COMMUNITY_INVITATION_OR_MEMBERSHIP_EVENT → community.invitation
 *
 * Technical events:
 *   message.sent, message.delivered, message.read
 *   attachment.uploaded, attachment.scanned, attachment.downloaded
 *   call.created, call.started, call.ended, call.failed
 *   consent.granted, consent.revoked
 *   referral.created, referral.sent, referral.accepted, referral.rejected, referral.completed
 *   conversation.closed
 *   clinical_record.created, clinical_record.amended
 */
@Injectable()
export class ConsultationEventsService {
  constructor(private readonly outbox: CaseOutboxService) {}

  private async emit(
    manager: EntityManager,
    input: {
      eventType: string;
      caseId: string;
      recipientUserId: string;
      payload?: Record<string, unknown>;
      correlationId?: string | null;
    },
  ): Promise<void> {
    await this.outbox.enqueue(manager, {
      eventType: input.eventType,
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      dedupeKey: `${input.eventType}:${input.caseId}:${randomUUID()}`,
      payload: input.payload ?? {},
      correlationId: input.correlationId ?? null,
    });
  }

  // ── Product Events (§13.2) ─────────────────────────────────────────

  async careRequestCreated(
    manager: EntityManager,
    input: { caseId: string; careRequestId: string; recipientUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_request.created',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { care_request_id: input.careRequestId },
    });
  }

  async matchingStarted(
    manager: EntityManager,
    input: { caseId: string; careRequestId: string; recipientUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_match.started',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { care_request_id: input.careRequestId },
    });
  }

  async providerRequestReceived(
    manager: EntityManager,
    input: {
      caseId: string;
      careRequestId: string;
      providerUserId: string;
      offerId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_match.offer.received',
      caseId: input.caseId,
      recipientUserId: input.providerUserId,
      payload: {
        care_request_id: input.careRequestId,
        offer_id: input.offerId,
      },
    });
  }

  async providerRequestedInformation(
    manager: EntityManager,
    input: {
      caseId: string;
      careRequestId: string;
      providerUserId: string;
      patientUserId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_match.information_requested',
      caseId: input.caseId,
      recipientUserId: input.patientUserId,
      payload: {
        care_request_id: input.careRequestId,
        provider_user_id: input.providerUserId,
      },
    });
  }

  async providerAccepted(
    manager: EntityManager,
    input: {
      caseId: string;
      careRequestId: string;
      providerUserId: string;
      patientUserId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_match.offer.accepted',
      caseId: input.caseId,
      recipientUserId: input.patientUserId,
      payload: {
        care_request_id: input.careRequestId,
        provider_user_id: input.providerUserId,
      },
    });
  }

  async providerRejected(
    manager: EntityManager,
    input: {
      caseId: string;
      careRequestId: string;
      providerUserId: string;
      patientUserId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_match.offer.rejected',
      caseId: input.caseId,
      recipientUserId: input.patientUserId,
      payload: {
        care_request_id: input.careRequestId,
        provider_user_id: input.providerUserId,
      },
    });
  }

  async patientConfirmedProvider(
    manager: EntityManager,
    input: {
      caseId: string;
      careRequestId: string;
      assignmentId: string;
      patientUserId: string;
      providerUserId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'care_assignment.patient_confirmed',
      caseId: input.caseId,
      recipientUserId: input.providerUserId,
      payload: {
        care_request_id: input.careRequestId,
        assignment_id: input.assignmentId,
        patient_user_id: input.patientUserId,
      },
    });
  }

  async paymentCompleted(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; paymentId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'payment.completed',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { payment_id: input.paymentId },
    });
  }

  async bookingConfirmed(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; bookingId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'booking.confirmed',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { booking_id: input.bookingId },
    });
  }

  async bookingRescheduled(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      bookingId: string;
      newSlotId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'booking.rescheduled',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        booking_id: input.bookingId,
        new_slot_id: input.newSlotId,
      },
    });
  }

  async bookingCancelled(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      bookingId: string;
      refundAmountMinor?: number;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'booking.cancelled',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        booking_id: input.bookingId,
        refund_amount_minor: input.refundAmountMinor ?? 0,
      },
    });
  }

  async waitlistSlotAvailable(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      waitlistId: string;
      slotId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'waitlist.slot_available',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        waitlist_id: input.waitlistId,
        slot_id: input.slotId,
      },
    });
  }

  async intakeQuestionnaireReminder(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      bookingId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'intake.questionnaire_reminder',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { booking_id: input.bookingId },
    });
  }

  async sessionStarted(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; sessionId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'session.started',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { session_id: input.sessionId },
    });
  }

  async sessionEnded(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; sessionId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'session.ended',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { session_id: input.sessionId },
    });
  }

  async patientSharedInformation(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'patient.information_shared',
      caseId: input.caseId,
      recipientUserId: input.providerUserId,
      payload: { patient_user_id: input.recipientUserId },
    });
  }

  async consultationSummaryRecorded(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      recordId: string;
      version: number;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'clinical_record.finalized',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        record_id: input.recordId,
        version: input.version,
      },
    });
  }

  async followUpCreated(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      followUpId: string;
      followUpType: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'follow_up.created',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        follow_up_id: input.followUpId,
        follow_up_type: input.followUpType,
      },
    });
  }

  async communityInvitation(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; communityId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'community.invitation',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { community_id: input.communityId },
    });
  }

  // ── Technical Events ───────────────────────────────────────────────

  async messageSent(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      messageId: string;
      conversationId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'message.sent',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        message_id: input.messageId,
        conversation_id: input.conversationId,
      },
    });
  }

  async messageDelivered(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      messageId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'message.delivered',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { message_id: input.messageId },
    });
  }

  async messageRead(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      messageId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'message.read',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { message_id: input.messageId },
    });
  }

  async attachmentUploaded(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      attachmentId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'attachment.uploaded',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { attachment_id: input.attachmentId },
    });
  }

  async attachmentScanned(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      attachmentId: string;
      scanState: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'attachment.scanned',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        attachment_id: input.attachmentId,
        scan_state: input.scanState,
      },
    });
  }

  async attachmentDownloaded(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      attachmentId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'attachment.downloaded',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { attachment_id: input.attachmentId },
    });
  }

  async callCreated(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      callId: string;
      callType: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'call.created',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { call_id: input.callId, call_type: input.callType },
    });
  }

  async callStarted(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; callId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'call.started',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { call_id: input.callId },
    });
  }

  async callEnded(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; callId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'call.ended',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { call_id: input.callId },
    });
  }

  async callFailed(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      callId: string;
      reason: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'call.failed',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { call_id: input.callId, reason: input.reason },
    });
  }

  async consentGranted(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      consentId: string;
      purpose: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'consent.granted',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { consent_id: input.consentId, purpose: input.purpose },
    });
  }

  async consentRevoked(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      consentId: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'consent.revoked',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { consent_id: input.consentId },
    });
  }

  async referralCreated(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      referralId: string;
      targetDomain: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'referral.created',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        referral_id: input.referralId,
        target_domain: input.targetDomain,
      },
    });
  }

  async referralSent(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; referralId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'referral.sent',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { referral_id: input.referralId },
    });
  }

  async referralAccepted(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; referralId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'referral.accepted',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { referral_id: input.referralId },
    });
  }

  async referralRejected(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; referralId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'referral.rejected',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { referral_id: input.referralId },
    });
  }

  async referralCompleted(
    manager: EntityManager,
    input: { caseId: string; recipientUserId: string; referralId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'referral.completed',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { referral_id: input.referralId },
    });
  }

  async conversationClosed(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      conversationId: string;
      reason: string;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'conversation.closed',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: {
        conversation_id: input.conversationId,
        reason: input.reason,
      },
    });
  }

  async clinicalRecordCreated(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      recordId: string;
      version: number;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'clinical_record.created',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { record_id: input.recordId, version: input.version },
    });
  }

  async clinicalRecordAmended(
    manager: EntityManager,
    input: {
      caseId: string;
      recipientUserId: string;
      recordId: string;
      version: number;
    },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'clinical_record.amended',
      caseId: input.caseId,
      recipientUserId: input.recipientUserId,
      payload: { record_id: input.recordId, version: input.version },
    });
  }
}
