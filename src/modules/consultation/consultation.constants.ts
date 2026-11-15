import { ConflictException, ForbiddenException } from '@nestjs/common';

/**
 * Phase 5 — Consultation Lifecycle & Communication constants.
 *
 * ServiceCase IS the CareSession — no parallel session entity.
 * Conversation time-window is backend-enforced.
 * ClinicalRecord is versioned and scoped (Doctor/Pharmacist).
 * CallSession is foundation only — no real RTC, no recording.
 */

export const CLINICAL_OPS_SERVICE = 'clinical-ops' as const;
export const CONTINUITY_OPS_SERVICE = 'continuity-ops' as const;

// ── Conversation state machine ───────────────────────────────────────────
export type ConversationStatus =
  'CREATED' | 'ACTIVE' | 'CLOSING' | 'CLOSED' | 'ARCHIVED';

export const CONVERSATION_TRANSITIONS: ReadonlyArray<{
  from: ConversationStatus;
  to: ConversationStatus;
  event: string;
}> = [
  { from: 'CREATED', to: 'ACTIVE', event: 'conversation.activated' },
  { from: 'CREATED', to: 'CLOSED', event: 'conversation.closed' },
  { from: 'ACTIVE', to: 'CLOSING', event: 'conversation.closing' },
  { from: 'CLOSING', to: 'CLOSED', event: 'conversation.closed' },
  { from: 'ACTIVE', to: 'CLOSED', event: 'conversation.closed' },
  { from: 'CLOSED', to: 'ARCHIVED', event: 'conversation.archived' },
];

/**
 * Phase 1-4 created conversations with status 'open'. Phase 5 uses the
 * CREATED/ACTIVE/CLOSING/CLOSED/ARCHIVED machine. Normalize legacy rows so
 * they participate in the same lifecycle instead of failing transitions.
 */
export function normalizeConversationStatus(
  status: string,
): ConversationStatus {
  if (status === 'open') return 'ACTIVE';
  return status as ConversationStatus;
}

export function assertConversationTransition(
  from: ConversationStatus,
  to: ConversationStatus,
): void {
  const allowed = CONVERSATION_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_CONVERSATION_TRANSITION: ${from} -> ${to}`,
    );
  }
}

// ── Message delivery states ────────────────────────────────────────────
export type MessageDeliveryState =
  'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export const MESSAGE_DELIVERY_TRANSITIONS: ReadonlyArray<{
  from: MessageDeliveryState;
  to: MessageDeliveryState;
}> = [
  { from: 'ACCEPTED', to: 'SENT' },
  { from: 'ACCEPTED', to: 'FAILED' },
  { from: 'SENT', to: 'DELIVERED' },
  { from: 'SENT', to: 'FAILED' },
  { from: 'DELIVERED', to: 'READ' },
];

export function assertMessageDeliveryTransition(
  from: MessageDeliveryState,
  to: MessageDeliveryState,
): void {
  const allowed = MESSAGE_DELIVERY_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_MESSAGE_DELIVERY_TRANSITION: ${from} -> ${to}`,
    );
  }
}

// ── CallSession state machine ──────────────────────────────────────────
export type CallSessionStatus =
  | 'CREATED'
  | 'PREPARING'
  | 'READY'
  | 'ACTIVE'
  | 'INTERRUPTED'
  | 'ENDED'
  | 'CANCELLED'
  | 'FAILED';

export const CALL_SESSION_TRANSITIONS: ReadonlyArray<{
  from: CallSessionStatus;
  to: CallSessionStatus;
  event: string;
}> = [
  { from: 'CREATED', to: 'PREPARING', event: 'call.preparing' },
  { from: 'CREATED', to: 'CANCELLED', event: 'call.cancelled' },
  { from: 'CREATED', to: 'FAILED', event: 'call.failed' },
  { from: 'PREPARING', to: 'READY', event: 'call.ready' },
  { from: 'PREPARING', to: 'FAILED', event: 'call.failed' },
  { from: 'PREPARING', to: 'CANCELLED', event: 'call.cancelled' },
  { from: 'READY', to: 'ACTIVE', event: 'call.active' },
  { from: 'READY', to: 'CANCELLED', event: 'call.cancelled' },
  { from: 'ACTIVE', to: 'ENDED', event: 'call.ended' },
  { from: 'ACTIVE', to: 'INTERRUPTED', event: 'call.interrupted' },
  { from: 'INTERRUPTED', to: 'ACTIVE', event: 'call.recovered' },
  { from: 'INTERRUPTED', to: 'ENDED', event: 'call.ended' },
  { from: 'INTERRUPTED', to: 'FAILED', event: 'call.failed' },
];

export function assertCallSessionTransition(
  from: CallSessionStatus,
  to: CallSessionStatus,
): void {
  const allowed = CALL_SESSION_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(`INVALID_CALL_TRANSITION: ${from} -> ${to}`);
  }
}

// ── ClinicalRecord state machine ───────────────────────────────────────
export type ClinicalRecordStatus =
  'DRAFT' | 'FINALIZED' | 'AMENDED' | 'SUPERSEDED';

export const CLINICAL_RECORD_TRANSITIONS: ReadonlyArray<{
  from: ClinicalRecordStatus;
  to: ClinicalRecordStatus;
  event: string;
}> = [
  { from: 'DRAFT', to: 'FINALIZED', event: 'clinical.finalized' },
  { from: 'FINALIZED', to: 'AMENDED', event: 'clinical.amended' },
  { from: 'FINALIZED', to: 'SUPERSEDED', event: 'clinical.superseded' },
  { from: 'AMENDED', to: 'SUPERSEDED', event: 'clinical.superseded' },
];

export function assertClinicalRecordTransition(
  from: ClinicalRecordStatus,
  to: ClinicalRecordStatus,
): void {
  const allowed = CLINICAL_RECORD_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_CLINICAL_RECORD_TRANSITION: ${from} -> ${to}`,
    );
  }
}

// ── Referral state machine ─────────────────────────────────────────────
export type ReferralStatus =
  | 'DRAFT'
  | 'PENDING_CONSENT'
  | 'READY_FOR_TRANSFER'
  | 'SENT'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'COMPLETED'
  | 'CANCELLED';

export const REFERRAL_TRANSITIONS: ReadonlyArray<{
  from: ReferralStatus;
  to: ReferralStatus;
  event: string;
}> = [
  { from: 'DRAFT', to: 'PENDING_CONSENT', event: 'referral.pending_consent' },
  { from: 'DRAFT', to: 'CANCELLED', event: 'referral.cancelled' },
  {
    from: 'PENDING_CONSENT',
    to: 'READY_FOR_TRANSFER',
    event: 'referral.ready_for_transfer',
  },
  { from: 'PENDING_CONSENT', to: 'CANCELLED', event: 'referral.cancelled' },
  { from: 'PENDING_CONSENT', to: 'EXPIRED', event: 'referral.expired' },
  { from: 'READY_FOR_TRANSFER', to: 'SENT', event: 'referral.sent' },
  { from: 'READY_FOR_TRANSFER', to: 'CANCELLED', event: 'referral.cancelled' },
  { from: 'SENT', to: 'ACCEPTED', event: 'referral.accepted' },
  { from: 'SENT', to: 'REJECTED', event: 'referral.rejected' },
  { from: 'SENT', to: 'EXPIRED', event: 'referral.expired' },
  { from: 'ACCEPTED', to: 'COMPLETED', event: 'referral.completed' },
  { from: 'ACCEPTED', to: 'CANCELLED', event: 'referral.cancelled' },
];

export function assertReferralTransition(
  from: ReferralStatus,
  to: ReferralStatus,
): void {
  const allowed = REFERRAL_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_REFERRAL_TRANSITION: ${from} -> ${to}`,
    );
  }
}

// ── FollowUp state machine ─────────────────────────────────────────────
export type FollowUpStatus =
  'SCHEDULED' | 'PENDING' | 'COMPLETED' | 'CANCELLED';

export const FOLLOW_UP_TRANSITIONS: ReadonlyArray<{
  from: FollowUpStatus;
  to: FollowUpStatus;
  event: string;
}> = [
  { from: 'SCHEDULED', to: 'PENDING', event: 'follow_up.pending' },
  { from: 'SCHEDULED', to: 'CANCELLED', event: 'follow_up.cancelled' },
  { from: 'PENDING', to: 'COMPLETED', event: 'follow_up.completed' },
  { from: 'PENDING', to: 'CANCELLED', event: 'follow_up.cancelled' },
];

export function assertFollowUpTransition(
  from: FollowUpStatus,
  to: FollowUpStatus,
): void {
  const allowed = FOLLOW_UP_TRANSITIONS.some(
    (t) => t.from === from && t.to === to,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_FOLLOW_UP_TRANSITION: ${from} -> ${to}`,
    );
  }
}

/**
 * Unwraps a single row from a TypeORM PostgreSQL query result.
 * For INSERT RETURNING, pg returns `[ row ]`.
 * For UPDATE RETURNING, TypeORM returns `[ [ row ], count ]`.
 * This helper safely handles both shapes.
 */
export function unwrapRow<T = Record<string, unknown>>(result: unknown): T {
  if (Array.isArray(result)) {
    if (result.length > 0 && Array.isArray(result[0])) {
      return (result[0] as T[])[0];
    }
    return (result as T[])[0];
  }
  return result as T;
}

// ── Read-access authorization (IDOR protection) ────────────────────────
/**
 * Verifies that a requester may read data belonging to a service case.
 * Allowed: the case patient, the assigned provider, or platform admins.
 * Everything else is denied — role alone is never sufficient.
 */
export function assertCaseReadAccess(
  serviceCase: Record<string, unknown>,
  requesterUserId: string,
  requesterRole: string,
): void {
  if (requesterRole === 'admin' || requesterRole === 'super_admin') {
    return;
  }
  if (
    serviceCase.patient_user_id === requesterUserId ||
    serviceCase.assigned_provider_user_id === requesterUserId
  ) {
    return;
  }
  throw new ForbiddenException('NOT_CASE_PARTICIPANT');
}

// ── Clinical scope validation ──────────────────────────────────────────
export const DOCTOR_CLINICAL_FIELDS = [
  'reason_for_visit',
  'confirmed_history',
  'patient_shared_info',
  'provider_findings',
  'provider_assessment',
  'recommendations',
  'care_plan',
  'prescription_reference_id',
  'need_follow_up',
  'referral_specialty',
] as const;

export const PHARMACIST_CLINICAL_FIELDS = [
  'reason_for_visit',
  'confirmed_history',
  'patient_shared_info',
  'provider_findings',
  'recommendations',
  'care_plan',
  'need_follow_up',
  'referral_specialty',
] as const;

export function assertClinicalScope(
  authorRole: string,
  fields: Record<string, unknown>,
): void {
  const allowed =
    authorRole === 'doctor'
      ? DOCTOR_CLINICAL_FIELDS
      : PHARMACIST_CLINICAL_FIELDS;
  for (const key of Object.keys(fields)) {
    if (
      fields[key] !== null &&
      fields[key] !== undefined &&
      !(allowed as readonly string[]).includes(key)
    ) {
      throw new ConflictException(
        `CLINICAL_SCOPE_VIOLATION: ${authorRole} cannot set ${key}`,
      );
    }
  }
}
