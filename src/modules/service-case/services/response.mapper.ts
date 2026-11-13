import { ServiceCase } from '../entities/service-case.entity';
import { CasePayment, CaseRefund } from '../entities/financial.entity';
import { CaseMessage } from '../entities/conversation.entity';
import { CaseAttachment } from '../entities/service-case.entity';
import { CaseConsent, CaseFeedback } from '../entities/service-case.entity';

/** Explicit response shapes: no encrypted column or internal dedupe key leaks. */
export function caseResponse(row: ServiceCase): Record<string, unknown> {
  return {
    case_id: row.case_id,
    case_number: row.case_number,
    domain: row.domain,
    service_type_key: row.service_type_key,
    status: row.status,
    priority: row.priority,
    owner_user_id: row.owner_user_id,
    patient_user_id: row.patient_user_id,
    requester_type: row.requester_type,
    actual_patient_id: row.actual_patient_id,
    physical_country_code: row.physical_country_code,
    intake_session_id: row.intake_session_id,
    safety_disposition: row.safety_disposition,
    topic_id: row.topic_id,
    intent_id: row.intent_id,
    catalog_snapshot: row.catalog_snapshot,
    policy_snapshot: row.policy_snapshot,
    policy_snapshot_version: row.policy_snapshot_version,
    price_snapshot: row.price_snapshot,
    payment_id: row.payment_id,
    conversation_id: row.conversation_id,
    assigned_provider_user_id: row.assigned_provider_user_id,
    follow_up_count: row.follow_up_count,
    acceptance_due_at: row.acceptance_due_at?.toISOString() ?? null,
    first_response_due_at: row.first_response_due_at?.toISOString() ?? null,
    final_answer_due_at: row.final_answer_due_at?.toISOString() ?? null,
    patient_reply_due_at: row.patient_reply_due_at?.toISOString() ?? null,
    sla_warning_at: row.sla_warning_at?.toISOString() ?? null,
    sla_breached_at: row.sla_breached_at?.toISOString() ?? null,
    submitted_at: row.submitted_at?.toISOString() ?? null,
    accepted_at: row.accepted_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
    chat_started_at: row.chat_started_at?.toISOString() ?? null,
    chat_expires_at: row.chat_expires_at?.toISOString() ?? null,
    closed_at: row.closed_at?.toISOString() ?? null,
    close_reason_code: row.close_reason_code ?? null,
    end_requested_at: row.end_requested_at?.toISOString() ?? null,
    end_requested_by: row.end_requested_by ?? null,
    end_confirmed_at: row.end_confirmed_at?.toISOString() ?? null,
    appeal_deadline_at: row.appeal_deadline_at?.toISOString() ?? null,
    access_expires_at: row.access_expires_at?.toISOString() ?? null,
    response_cycle_started_at:
      row.response_cycle_started_at?.toISOString() ?? null,
    response_cycle_due_at: row.response_cycle_due_at?.toISOString() ?? null,
    last_patient_message_at: row.last_patient_message_at?.toISOString() ?? null,
    last_provider_response_at:
      row.last_provider_response_at?.toISOString() ?? null,
    acceptance_expired_at: row.acceptance_expired_at?.toISOString() ?? null,
    auto_closed: row.auto_closed ?? false,
    created_at: row.created_at?.toISOString() ?? null,
  };
}

export function paymentResponse(row: CasePayment): Record<string, unknown> {
  return {
    payment_id: row.payment_id,
    case_id: row.case_id,
    gateway: row.gateway,
    payment_reference: row.payment_reference,
    authority: row.authority,
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    commission_bps: row.commission_bps,
    commission_minor: Number(row.commission_minor),
    provider_share_minor: Number(row.provider_share_minor),
    status: row.status,
    transaction_reference: row.transaction_reference,
    verified_at: row.verified_at?.toISOString() ?? null,
    failed_at: row.failed_at?.toISOString() ?? null,
    last_error_code: row.last_error_code,
  };
}

export function refundResponse(row: CaseRefund): Record<string, unknown> {
  return {
    refund_id: row.refund_id,
    case_id: row.case_id,
    payment_id: row.payment_id,
    amount_minor: Number(row.amount_minor),
    status: row.status,
    transaction_reference: row.transaction_reference,
    last_error_code: row.last_error_code,
    completed_at: row.completed_at?.toISOString() ?? null,
  };
}

export function messageResponse(row: CaseMessage): Record<string, unknown> {
  return {
    message_id: row.message_id,
    conversation_id: row.conversation_id,
    case_id: row.case_id,
    conversation_seq: row.conversation_seq,
    sender_user_id: row.sender_user_id,
    sender_role: row.sender_role,
    message_type: row.message_type,
    read_at: row.read_at?.toISOString() ?? null,
    created_at: row.created_at?.toISOString() ?? null,
  };
}

export function attachmentResponse(
  row: CaseAttachment,
): Record<string, unknown> {
  return {
    attachment_id: row.attachment_id,
    case_id: row.case_id,
    detected_mime_type: row.detected_mime_type,
    declared_mime_type: row.declared_mime_type,
    size_bytes: row.size_bytes,
    scan_status: row.scan_status,
    scan_state: row.scan_state,
    scan_attempts: row.scan_attempts,
    intake_session_id: row.intake_session_id ?? null,
    question_id: row.question_id ?? null,
    document_type: row.document_type ?? null,
    archived_at: row.archived_at?.toISOString() ?? null,
    created_at: row.created_at?.toISOString() ?? null,
  };
}

export function consentResponse(row: CaseConsent): Record<string, unknown> {
  return {
    consent_id: row.consent_id,
    case_id: row.case_id,
    purpose: row.purpose,
    scopes: row.scopes,
    status: row.status,
    policy_version: row.policy_version,
    granted_at: row.granted_at?.toISOString() ?? null,
    expires_at: row.expires_at?.toISOString() ?? null,
    revoked_at: row.revoked_at?.toISOString() ?? null,
  };
}

export function feedbackResponse(row: CaseFeedback): Record<string, unknown> {
  return {
    feedback_id: row.feedback_id,
    case_id: row.case_id,
    rating: row.rating,
    created_at: row.created_at?.toISOString() ?? null,
  };
}
