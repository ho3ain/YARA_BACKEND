/**
 * YARA Consultation Commerce — owner decisions.
 *
 * `FROZEN_DEFAULTS` preserves the 2026-11-07 version-1 policy rows for
 * backward-compatible snapshots. The 2026-11-07 consolidated owner document
 * is the higher-priority source: convergence migration
 * 1799900002004 installs version-2 active policies and the additive
 * `consultation_lifecycle` schema. Values the owner explicitly left open
 * remain null / inactive / admin-configurable and fail closed.
 */

import { createHash } from 'crypto';

export const COMMERCE_SCHEMA = 'consultation_commerce';
export const LIFECYCLE_SCHEMA = 'consultation_lifecycle';

/** 1 تومان = 10 ریال. All `*_minor` fields are stored in IRR (rial). */
export const IRR_PER_TOMAN = 10;
export const tomanToMinor = (toman: number): number => toman * IRR_PER_TOMAN;
export const COMMERCE_CURRENCY = 'IRR';

export const COMMERCE_POLICY_KEYS = [
  'trial',
  'pricing',
  'pro',
  'wallet',
  'settlement',
  'refund',
  'files',
  'safety',
  'operations',
  'doctor',
] as const;
export type CommercePolicyKey = (typeof COMMERCE_POLICY_KEYS)[number];

/** Dangerous changes require a second confirmation + reason + history. */
export const DANGEROUS_POLICY_KEYS: readonly CommercePolicyKey[] = [
  'pricing',
  'pro',
  'refund',
  'files',
  'safety',
  'wallet',
  'settlement',
];

export const SAFE_MEDICAL_MIME_WHITELIST = [
  'image/jpeg',
  'image/png',
  'application/pdf',
  'image/webp',
] as const;
export const DEFAULT_ALLOWED_MEDICAL_MIMES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;

export const SERVICE_TYPE_KEYS = ['pharmacist', 'doctor'] as const;
export type ServiceTypeKey = (typeof SERVICE_TYPE_KEYS)[number];
export const PAYMENT_METHODS = [
  'free_trial',
  'pro_quota',
  'cash',
  'compensatory',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const BALANCE_TYPES = ['cash', 'compensatory'] as const;
export type BalanceType = (typeof BALANCE_TYPES)[number];

/**
 * The consolidated owner document DECIDED the numeric SLA values, the 72-hour
 * access window, the 72-hour appeal window and the 14/28 settlement calendar.
 * Only the items below remain genuinely open. Do not invent them.
 */
export const OPEN_DECISION_KEYS = [
  'provider_platform_share',
  'gift_credit_priority',
  'pre_acceptance_hold_management',
  'topic_specialty_catalog',
  'emergency_detection_rules',
  'secure_archive_policy',
  'concurrent_chat_limit',
  'panel_queue_structure',
  'appeal_review_criteria',
  'management_report_details',
  'pro_plan_prices',
  'doctor_fee_minor',
  'doctor_in_pro',
  'pro_quota_compensation_after_expiry',
  'cash_wallet_withdrawal',
  'wallet_legal_structure',
  'psp_provider',
  'callback_signature',
  'malware_scanner_vendor',
  'monitoring_stack',
  'alert_thresholds',
  'on_call_owner',
  'consent_legal_text',
  'notification_templates_locale',
  'staging_production_authorization',
  'pro_plan_duration_days',
  'pro_third_plan_brand_name',
] as const;

/** Consolidated owner document section 15 — DECIDED values. */
export const LIFECYCLE_DEFAULTS = {
  acceptance_due_minutes: 30,
  response_due_minutes: 15,
  chat_duration_hours: 24,
  chat_warning_minutes: 60,
  record_access_hours: 72,
  appeal_window_hours: 72,
  settlement_calendar_days: [14, 28],
  provider_platform_share: null,
  reserve_minor: null,
  minimum_initial_top_up_minor: null, // section 1 excluded by owner
  initial_gift_credit_minor: null, // section 1 excluded by owner
  automatic_refund_on_sla_breach: true,
  automatic_refund_on_confirmed_appeal: true,
  doctor_structure_ready: true,
  doctor_enabled: false,
  doctor_fee_minor: null,
  chat_start_source: 'provider_first_chat_start',
  time_source: 'server',
} as const;

export const END_REASON_CODES = [
  'ANSWERED',
  'IN_PERSON_VISIT',
  'OUT_OF_SCOPE',
  'REFERRED_SPECIALIST',
  'MORE_EXAMINATION',
  'PATIENT_INACTIVE',
  'OTHER',
] as const;
export type EndReasonCode = (typeof END_REASON_CODES)[number];

export const APPEAL_REASON_CODES = [
  'NO_RESPONSE_IN_TIME',
  'INCOMPLETE_OR_UNCLEAR_ANSWER',
  'IRRELEVANT_ANSWER',
  'INAPPROPRIATE_BEHAVIOR',
  'UNANSWERED_QUESTIONS',
  'SCIENTIFICALLY_INCORRECT',
  'OTHER',
] as const;
export type AppealReasonCode = (typeof APPEAL_REASON_CODES)[number];

export const APPEAL_OUTCOMES = [
  'CONFIRMED_FULL',
  'CONFIRMED_PARTIAL',
  'REJECTED',
  'NEEDS_MORE_INFO',
] as const;
export type AppealOutcome = (typeof APPEAL_OUTCOMES)[number];

export const REPORT_REASON_CODES = [
  'INSULT_OR_DISRESPECT',
  'ADVERTISING_OR_SPAM',
  'IRRELEVANT_OR_HARASSMENT',
  'INAPPROPRIATE_INFORMATION',
  'THREAT_OR_ABUSE',
  'OTHER',
] as const;
export type ReportReasonCode = (typeof REPORT_REASON_CODES)[number];

export const REPORT_RESOLUTIONS = [
  'NO_ACTION',
  'WARNING',
  'TEMPORARY_RESTRICTION',
  'SUSPENSION',
] as const;
export type ReportResolution = (typeof REPORT_RESOLUTIONS)[number];

export const SURVEY_AXES = [
  'overall_satisfaction',
  'response_speed',
  'provider_behavior',
  'answer_usefulness',
] as const;
export type SurveyAxis = (typeof SURVEY_AXES)[number];

export const PROVIDER_EARNING_STATUSES = [
  'pending',
  'blocked',
  'settleable',
  'paid',
  'forfeited',
] as const;
export type ProviderEarningStatus = (typeof PROVIDER_EARNING_STATUSES)[number];

export interface FrozenDefaults {
  trial: {
    initial_count: number;
    pharmacist_enabled: boolean;
    doctor_enabled: boolean;
    lifetime_not_monthly: true;
    expires: false;
    transferable: false;
    added_to_cash_wallet: false;
    explicit_choice_required: true;
  };
  pricing: {
    single_price_minor: number;
    provider_share_minor: number;
    platform_share_minor: number;
    currency: string;
    price_source: 'admin_policy';
  };
  pro: {
    plan_quotas: number[];
    pharmacist_only: true;
    quota_carry_over: false;
    unused_quota_expires: true;
    trial_wiped_on_purchase: true;
    provider_share_independent_of_price: true;
    plan_prices_minor: null;
    duration_days: null;
  };
  wallet: {
    cash_withdrawal_enabled: false;
    transfer_between_users: false;
    interest_enabled: false;
    separated_balances: readonly string[];
  };
  settlement: {
    interval_days: number;
    reserved_minor: number;
    mode: 'manual_bank_transfer';
    earning_trigger: 'final_answer_and_completed_case';
  };
  refund: {
    automatic_refunds_enabled: false;
    approval_required: true;
    reason_required: true;
    by_purchase_type: true;
  };
  files: {
    allowed_mime_types: readonly string[];
    download_direct_disabled: true;
    secure_viewer_only: true;
    provider_access_until: 'case_closed';
    admin_support_content_access: false;
    absolute_screenshot_prevention_claimed: false;
    viewer_ttl_seconds: null;
  };
  safety: {
    automatic_emergency_detection: false;
    smart_triage: false;
    emergency_connection: false;
    immediate_response_promise: false;
    warning_required_in_request_flow: true;
    notice_text_fa: null;
  };
  operations: {
    incident_id_required: true;
    severity_impact_owner_required: true;
    root_cause_and_fix_verification_required: true;
    alert_on_critical: true;
    phi_in_general_logs: false;
    alert_thresholds: null;
    on_call_owner: null;
  };
  doctor: {
    enabled: false;
    fee_minor: null;
    in_pro: false;
    structure_ready: true;
  };
}

export const FROZEN_DEFAULTS: FrozenDefaults = {
  trial: {
    initial_count: 2,
    pharmacist_enabled: true,
    doctor_enabled: false,
    lifetime_not_monthly: true,
    expires: false,
    transferable: false,
    added_to_cash_wallet: false,
    explicit_choice_required: true,
  },
  pricing: {
    single_price_minor: tomanToMinor(50_000),
    provider_share_minor: tomanToMinor(35_000),
    platform_share_minor: tomanToMinor(15_000),
    currency: COMMERCE_CURRENCY,
    price_source: 'admin_policy',
  },
  pro: {
    plan_quotas: [8, 15, 20],
    pharmacist_only: true,
    quota_carry_over: false,
    unused_quota_expires: true,
    trial_wiped_on_purchase: true,
    provider_share_independent_of_price: true,
    plan_prices_minor: null,
    duration_days: null,
  },
  wallet: {
    cash_withdrawal_enabled: false,
    transfer_between_users: false,
    interest_enabled: false,
    separated_balances: ['cash', 'compensatory', 'free_trial', 'pro_quota'],
  },
  settlement: {
    interval_days: 14,
    reserved_minor: tomanToMinor(100_000),
    mode: 'manual_bank_transfer',
    earning_trigger: 'final_answer_and_completed_case',
  },
  refund: {
    automatic_refunds_enabled: false,
    approval_required: true,
    reason_required: true,
    by_purchase_type: true,
  },
  files: {
    allowed_mime_types: DEFAULT_ALLOWED_MEDICAL_MIMES,
    download_direct_disabled: true,
    secure_viewer_only: true,
    provider_access_until: 'case_closed',
    admin_support_content_access: false,
    absolute_screenshot_prevention_claimed: false,
    viewer_ttl_seconds: null,
  },
  safety: {
    automatic_emergency_detection: false,
    smart_triage: false,
    emergency_connection: false,
    immediate_response_promise: false,
    warning_required_in_request_flow: true,
    notice_text_fa: null,
  },
  operations: {
    incident_id_required: true,
    severity_impact_owner_required: true,
    root_cause_and_fix_verification_required: true,
    alert_on_critical: true,
    phi_in_general_logs: false,
    alert_thresholds: null,
    on_call_owner: null,
  },
  doctor: {
    enabled: false,
    fee_minor: null,
    in_pro: false,
    structure_ready: true,
  },
};

/** Version-2 active policy configs installed by migration 2004. */
export const CONVERGED_POLICY_V2: Record<
  CommercePolicyKey,
  Record<string, unknown>
> = {
  trial: {
    ...FROZEN_DEFAULTS.trial,
    doctor_structure_ready: true,
  },
  pricing: {
    single_price_minor: tomanToMinor(50_000),
    provider_share_minor: null,
    platform_share_minor: null,
    currency: COMMERCE_CURRENCY,
    price_source: 'admin_policy',
    share_decision_pending: true,
  },
  pro: {
    ...FROZEN_DEFAULTS.pro,
    doctor_structure_ready: true,
  },
  wallet: {
    ...FROZEN_DEFAULTS.wallet,
    gift_credit_minor: null,
    gift_credit_decision_pending: true,
  },
  settlement: {
    interval_days: null,
    reserved_minor: null,
    calendar_days: [...LIFECYCLE_DEFAULTS.settlement_calendar_days],
    appeal_window_hours: LIFECYCLE_DEFAULTS.appeal_window_hours,
    mode: 'manual_bank_transfer',
    earning_trigger: 'patient_confirmed_end_and_no_appeal',
  },
  refund: {
    automatic_refunds_enabled: false,
    approval_required: true,
    reason_required: true,
    by_purchase_type: true,
    automatic_on_sla_breach: true,
    automatic_on_confirmed_appeal: true,
    criteria_codes: [...APPEAL_REASON_CODES],
  },
  files: {
    ...FROZEN_DEFAULTS.files,
    provider_access_until: 'closed_plus_72h',
    viewer_ttl_seconds: null,
    access_window_hours: LIFECYCLE_DEFAULTS.record_access_hours,
  },
  safety: {
    ...FROZEN_DEFAULTS.safety,
    notice_text_fa: null,
    legal_approval_pending: true,
    emergency_detection_rules_pending: true,
  },
  operations: {
    ...FROZEN_DEFAULTS.operations,
    alert_thresholds: null,
    on_call_owner: null,
  },
  doctor: {
    ...FROZEN_DEFAULTS.doctor,
    structure_ready: true,
  },
};

export const COMMERCE_ADMIN_PERMISSION = 'consultation.commerce.manage';
export const COMMERCE_FINANCE_PERMISSION = 'consultation.finance.manage';
export const COMMERCE_OPS_SERVICE = 'consultation-commerce-ops';
export const LIFECYCLE_OPS_SERVICE = 'consultation-lifecycle-ops';
export const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000001';

export const TERMINAL_CASE_STATUSES = [
  'completed',
  'cancelled',
  'refunded',
] as const;
export const isTerminalCaseStatus = (status: string): boolean =>
  (TERMINAL_CASE_STATUSES as readonly string[]).includes(status);

export const DOCTOR_SERVICE_TYPE_KEY = 'doctor_consultation';
export const DOCTOR_SERVICE_TYPE_DESCRIPTOR = {
  key: DOCTOR_SERVICE_TYPE_KEY,
  enabled: false,
  fee_minor: null,
  in_pro: false,
  structure_ready: true,
  reason: 'DOCTOR_FEE_NOT_DECIDED',
} as const;

export const SUBSCRIPTION_CONVERGENCE = {
  mode: 'converged',
  legacy_501_routes_replaced: true,
  new_admin_namespace_preserved: true,
  owner_decision_date: '2026-11-07',
  consolidated_document_date: '2026-11-07',
} as const;

/** Mirrors backend helpers.ts stable stringify for config hashes. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(',')}}`;
}
export function hashConfig(config: Record<string, unknown>): string {
  return createHash('sha256').update(stableStringify(config)).digest('hex');
}
