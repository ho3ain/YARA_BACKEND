export const CARE_REQUEST_MODES = [
  'SMART_INSTANT',
  'SMART_SHORTLIST',
  'SPECIFIC_PROVIDER',
  'GUIDED_ROUTING',
  'CONTINUITY_OF_CARE',
] as const;
export type CareRequestMode = (typeof CARE_REQUEST_MODES)[number];

export const CARE_REQUEST_STATUSES = [
  'DRAFT',
  'SAFETY_EVALUATING',
  'EMERGENCY_STOPPED',
  'URGENT_REVIEW_PENDING',
  'CLOSED_REFERRED',
  'READY_FOR_MATCHING',
  'MATCHING_IN_PROGRESS',
  'AWAITING_PROVIDER_RESPONSE',
  'AWAITING_PATIENT_SHORTLIST_CHOICE',
  'AWAITING_PATIENT_CONFIRMATION',
  'NO_ELIGIBLE_PROVIDER',
  'ASSIGNED',
  'IN_CARE_SESSION',
  'CANCELLED',
] as const;
export type CareRequestStatus = (typeof CARE_REQUEST_STATUSES)[number];

export const OFFER_STATUSES = [
  'OFFERED',
  'PROVIDER_ACCEPTED',
  'PATIENT_CONFIRMED',
  'PATIENT_DECLINED',
  'CONFIRM_EXPIRED',
  'PROVIDER_DECLINED',
  'EXPIRED',
  'REVOKED_BY_SAFETY',
  'CANCELLED_BY_PATIENT',
  'SUPERSEDED',
] as const;
export type CareMatchOfferStatus = (typeof OFFER_STATUSES)[number];

export const TEHRAN_TIMEZONE = 'Asia/Tehran';
export const MATCHING_AI_EXECUTION_MODE =
  'DISABLED_DETERMINISTIC_ONLY' as const;
export const ALLOCATION_MODE_SEQUENTIAL = 'SEQUENTIAL' as const;

// ── Phase 3 Final Gap Closure ──────────────────────────────────────────
export const MATCHING_ENGINE_VERSION = 'phase3-v1' as const;

// Stage 3 statistical safeguards (engineering defaults, user-approved)
export const STAGE3_RANKING_DEFAULTS = {
  observation_window_days: 30,
  min_sample_size: 5,
  outlier_cap_multiplier: 3,
  missing_data_neutral: true,
} as const;

// Explicit legal transitions (§11.6) — backend rejects anything else.
export const CARE_REQUEST_TRANSITIONS: Record<
  CareRequestStatus,
  CareRequestStatus[]
> = {
  DRAFT: ['SAFETY_EVALUATING', 'CANCELLED'],
  SAFETY_EVALUATING: [
    'EMERGENCY_STOPPED',
    'URGENT_REVIEW_PENDING',
    'CLOSED_REFERRED',
    'READY_FOR_MATCHING',
    'CANCELLED',
  ],
  EMERGENCY_STOPPED: ['CLOSED_REFERRED', 'CANCELLED'],
  URGENT_REVIEW_PENDING: [
    'READY_FOR_MATCHING',
    'EMERGENCY_STOPPED',
    'CLOSED_REFERRED',
    'CANCELLED',
  ],
  CLOSED_REFERRED: ['CANCELLED'],
  READY_FOR_MATCHING: [
    'MATCHING_IN_PROGRESS',
    'AWAITING_PATIENT_SHORTLIST_CHOICE',
    'NO_ELIGIBLE_PROVIDER',
    'CANCELLED',
  ],
  MATCHING_IN_PROGRESS: [
    'AWAITING_PROVIDER_RESPONSE',
    'AWAITING_PATIENT_SHORTLIST_CHOICE',
    'NO_ELIGIBLE_PROVIDER',
    'CANCELLED',
  ],
  AWAITING_PROVIDER_RESPONSE: [
    'AWAITING_PATIENT_CONFIRMATION',
    'READY_FOR_MATCHING',
    'NO_ELIGIBLE_PROVIDER',
    'CANCELLED',
  ],
  AWAITING_PATIENT_SHORTLIST_CHOICE: [
    'AWAITING_PROVIDER_RESPONSE',
    'AWAITING_PATIENT_CONFIRMATION',
    'NO_ELIGIBLE_PROVIDER',
    'CANCELLED',
  ],
  AWAITING_PATIENT_CONFIRMATION: [
    'ASSIGNED',
    'READY_FOR_MATCHING',
    'NO_ELIGIBLE_PROVIDER',
    'CANCELLED',
  ],
  NO_ELIGIBLE_PROVIDER: ['READY_FOR_MATCHING', 'CANCELLED'],
  ASSIGNED: ['IN_CARE_SESSION', 'CANCELLED'],
  IN_CARE_SESSION: ['CANCELLED'],
  CANCELLED: [],
};

export const OFFER_TRANSITIONS: Record<
  CareMatchOfferStatus,
  CareMatchOfferStatus[]
> = {
  OFFERED: [
    'PROVIDER_ACCEPTED',
    'PROVIDER_DECLINED',
    'EXPIRED',
    'REVOKED_BY_SAFETY',
    'CANCELLED_BY_PATIENT',
    'SUPERSEDED',
  ],
  PROVIDER_ACCEPTED: [
    'PATIENT_CONFIRMED',
    'PATIENT_DECLINED',
    'CONFIRM_EXPIRED',
    'REVOKED_BY_SAFETY',
    'CANCELLED_BY_PATIENT',
  ],
  PATIENT_CONFIRMED: [],
  PATIENT_DECLINED: [],
  CONFIRM_EXPIRED: [],
  PROVIDER_DECLINED: [],
  EXPIRED: [],
  REVOKED_BY_SAFETY: [],
  CANCELLED_BY_PATIENT: [],
  SUPERSEDED: [],
};

export function assertCareRequestTransition(
  from: CareRequestStatus,
  to: CareRequestStatus,
): void {
  const allowed = CARE_REQUEST_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`INVALID_CARE_REQUEST_TRANSITION:${from}->${to}`);
  }
}

export function assertOfferTransition(
  from: CareMatchOfferStatus,
  to: CareMatchOfferStatus,
): void {
  const allowed = OFFER_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`INVALID_OFFER_TRANSITION:${from}->${to}`);
  }
}
