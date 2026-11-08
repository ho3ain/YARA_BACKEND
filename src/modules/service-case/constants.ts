/**
 * Sprint 1 — Shared Service & Case Management Core.
 *
 * This file is deliberately pharmacist-agnostic. The vocabulary, transition
 * matrix and event names apply to ANY service domain (pharmacist, medical,
 * Yara support). Domain-specific business rules live in the domain module.
 */
export const SERVICE_DOMAINS = [
  'pharmacist_services',
  'medical_services',
  'yara_support',
  'help_center',
] as const;
export type ServiceDomain = (typeof SERVICE_DOMAINS)[number];

export const CASE_STATUSES = [
  'draft',
  'awaiting_payment',
  'submitted',
  'awaiting_assignment',
  'accepted',
  'awaiting_patient',
  'in_consultation',
  'referred',
  'answered',
  'completed',
  'cancelled',
  'refunded',
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const TERMINAL_CASE_STATUSES: readonly CaseStatus[] = [
  'completed',
  'cancelled',
  'refunded',
];

export type CaseActorKind = 'patient' | 'provider' | 'admin' | 'system';

/** Preconditions are evaluated by WorkflowService, never by a plain update. */
export type TransitionPrecondition =
  | 'none'
  | 'pricing_configured'
  | 'payment_verified'
  | 'assignment_offer_valid'
  | 'final_answer_present'
  | 'referral_recorded'
  | 'refund_confirmed'
  | 'unpaid'
  | 'admin_override_reason';

export interface TransitionRule {
  readonly from: CaseStatus;
  readonly to: CaseStatus;
  readonly actors: readonly CaseActorKind[];
  readonly precondition: TransitionPrecondition;
  readonly auditEvent: string;
  readonly notificationEvent: string | null;
}

/**
 * The SINGLE authoritative state machine. A status change without a matching
 * rule is impossible at the service layer; the DB CHECK constraint is the
 * backstop, not the source of truth.
 */
export const CASE_TRANSITIONS: readonly TransitionRule[] = [
  {
    from: 'draft',
    to: 'awaiting_payment',
    actors: ['patient'],
    precondition: 'pricing_configured',
    auditEvent: 'case.submitted',
    notificationEvent: 'case.submitted',
  },
  {
    from: 'draft',
    to: 'cancelled',
    actors: ['patient'],
    precondition: 'unpaid',
    auditEvent: 'case.cancelled',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'awaiting_payment',
    to: 'submitted',
    actors: ['system'],
    precondition: 'payment_verified',
    auditEvent: 'payment.verified',
    notificationEvent: 'payment.verified',
  },
  {
    from: 'awaiting_payment',
    to: 'cancelled',
    actors: ['patient'],
    precondition: 'unpaid',
    auditEvent: 'case.cancelled',
    notificationEvent: 'case.cancelled',
  },
  {
    // Launch-readiness: a pending (not-yet-charged) consultation order moves
    // the case into the provider queue ATOMICALLY with order creation. The
    // patient actor is server-resolved; no entitlement is consumed here.
    from: 'awaiting_payment',
    to: 'awaiting_assignment',
    actors: ['patient'],
    precondition: 'none',
    auditEvent: 'case.queued_pending_acceptance',
    notificationEvent: null,
  },
  {
    from: 'submitted',
    to: 'awaiting_assignment',
    actors: ['system'],
    precondition: 'payment_verified',
    auditEvent: 'case.status_changed',
    notificationEvent: 'case.queued',
  },
  {
    // Same pending-order path when a legacy submitted row is reconciled.
    from: 'submitted',
    to: 'awaiting_assignment',
    actors: ['patient'],
    precondition: 'none',
    auditEvent: 'case.queued_pending_acceptance',
    notificationEvent: null,
  },
  {
    from: 'submitted',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'awaiting_assignment',
    to: 'accepted',
    actors: ['provider'],
    precondition: 'assignment_offer_valid',
    auditEvent: 'case.accepted',
    notificationEvent: 'case.accepted',
  },
  {
    from: 'awaiting_assignment',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    // Launch-readiness: the patient may cancel BEFORE provider acceptance.
    // The pending order is cancelled with no charge by the lifecycle service.
    from: 'awaiting_assignment',
    to: 'cancelled',
    actors: ['patient'],
    precondition: 'none',
    auditEvent: 'case.cancelled_before_acceptance',
    notificationEvent: null,
  },
  {
    from: 'awaiting_assignment',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'accepted',
    to: 'in_consultation',
    actors: ['provider'],
    precondition: 'none',
    auditEvent: 'case.status_changed',
    notificationEvent: null,
  },
  {
    from: 'accepted',
    to: 'awaiting_patient',
    actors: ['provider'],
    precondition: 'none',
    auditEvent: 'additional_information.requested',
    notificationEvent: 'additional_information.requested',
  },
  {
    from: 'accepted',
    to: 'answered',
    actors: ['provider'],
    precondition: 'final_answer_present',
    auditEvent: 'final_answer.submitted',
    notificationEvent: 'final_answer.submitted',
  },
  {
    from: 'accepted',
    to: 'referred',
    actors: ['provider'],
    precondition: 'referral_recorded',
    auditEvent: 'case.referred',
    notificationEvent: 'case.referred',
  },
  {
    from: 'accepted',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'accepted',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'awaiting_patient',
    to: 'in_consultation',
    actors: ['patient'],
    precondition: 'none',
    auditEvent: 'patient.replied',
    notificationEvent: 'patient.replied',
  },
  {
    from: 'awaiting_patient',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'awaiting_patient',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'in_consultation',
    to: 'awaiting_patient',
    actors: ['provider'],
    precondition: 'none',
    auditEvent: 'additional_information.requested',
    notificationEvent: 'additional_information.requested',
  },
  {
    from: 'in_consultation',
    to: 'answered',
    actors: ['provider'],
    precondition: 'final_answer_present',
    auditEvent: 'final_answer.submitted',
    notificationEvent: 'final_answer.submitted',
  },
  {
    from: 'in_consultation',
    to: 'referred',
    actors: ['provider'],
    precondition: 'referral_recorded',
    auditEvent: 'case.referred',
    notificationEvent: 'case.referred',
  },
  {
    from: 'in_consultation',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'in_consultation',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'referred',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'referred',
    to: 'completed',
    actors: ['patient'],
    precondition: 'referral_recorded',
    auditEvent: 'case.completed',
    notificationEvent: 'case.completed',
  },
  {
    from: 'referred',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'answered',
    to: 'cancelled',
    actors: ['admin'],
    precondition: 'admin_override_reason',
    auditEvent: 'administrative_override',
    notificationEvent: 'case.cancelled',
  },
  {
    from: 'answered',
    to: 'completed',
    actors: ['patient'],
    precondition: 'final_answer_present',
    auditEvent: 'case.completed',
    notificationEvent: 'case.completed',
  },
  {
    from: 'answered',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  {
    from: 'completed',
    to: 'refunded',
    actors: ['admin'],
    precondition: 'refund_confirmed',
    auditEvent: 'refund.completed',
    notificationEvent: 'refund.completed',
  },
  // Consolidated consultation lifecycle (owner document 2026-11-07).
  // All new status changes go through the SAME state machine; no parallel
  // workflow is introduced. Notification templates are not approved, so these
  // rules publish no fabricated notification.
  {
    from: 'awaiting_assignment',
    to: 'cancelled',
    actors: ['system'],
    precondition: 'none',
    auditEvent: 'case.acceptance_expired',
    notificationEvent: null,
  },
  ...(['accepted', 'awaiting_patient', 'in_consultation'] as const).flatMap(
    (from) =>
      [
        {
          from,
          to: 'cancelled' as const,
          actors: ['system'] as const,
          precondition: 'none' as const,
          auditEvent: 'case.provider_sla_breached',
          notificationEvent: null,
        },
        {
          from,
          to: 'completed' as const,
          actors: ['system'] as const,
          precondition: 'none' as const,
          auditEvent: 'chat.auto_closed',
          notificationEvent: null,
        },
        {
          from,
          to: 'completed' as const,
          actors: ['patient'] as const,
          precondition: 'none' as const,
          auditEvent: 'case.completed',
          notificationEvent: null,
        },
      ] as const,
  ),
] as const;

export const CASE_AUDIT_EVENTS = [
  'case.created',
  'case.submitted',
  'payment.initiated',
  'payment.verified',
  'payment.failed',
  'refund.requested',
  'refund.completed',
  'pharmacist.assigned',
  'assignment.rejected',
  'case.accepted',
  'case.status_changed',
  'message.sent',
  'attachment.uploaded',
  'attachment.accessed',
  'additional_information.requested',
  'patient.replied',
  'final_answer.submitted',
  'case.referred',
  'case.completed',
  'case.cancelled',
  'consent.granted',
  'consent.revoked',
  'administrative_override',
  'sla.warning',
  'sla.breached',
  'feedback.submitted',
  'case.acceptance_expired',
  'case.provider_sla_breached',
  'chat.auto_closed',
] as const;
export type CaseAuditEvent = (typeof CASE_AUDIT_EVENTS)[number];

export function findTransition(
  from: CaseStatus,
  to: CaseStatus,
  actor: CaseActorKind,
): TransitionRule | null {
  return (
    CASE_TRANSITIONS.find(
      (rule) =>
        rule.from === from && rule.to === to && rule.actors.includes(actor),
    ) ?? null
  );
}

export function isTerminal(status: CaseStatus): boolean {
  return TERMINAL_CASE_STATUSES.includes(status);
}

/** Statuses in which a conversation participant may write a normal message. */
export const MESSAGE_WRITABLE_STATUSES: readonly CaseStatus[] = [
  'accepted',
  'awaiting_patient',
  'in_consultation',
];
