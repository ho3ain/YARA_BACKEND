/**
 * YARA Consultation Commerce — frozen owner decisions (2026-11-07).
 *
 * Every value below is an INITIAL, ADMIN-EDITABLE policy value, never a
 * hardcoded business rule. `owner_frozen` means it came from the owner's
 * "Business & Feature Freeze" document; it does NOT mean a legal or release
 * approval. Values that the document left open are `null` and fail closed.
 */
export const COMMERCE_SCHEMA = 'consultation_commerce';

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

/** Only formats with a real signature check may ever be enabled by an admin. */
export const SAFE_MEDICAL_MIME_WHITELIST = [
  'image/jpeg',
  'image/png',
  'application/pdf',
  'image/webp',
] as const;

/** §8 default: JPG/JPEG + PNG + PDF. WebP stays in the safe whitelist only. */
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

/** §15 — explicitly LEFT OPEN by the owner. Never invent a value. */
export const OPEN_DECISION_KEYS = [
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
  'medical_archive_retention',
  'sla_numeric_values',
  'notification_templates_locale',
  'staging_production_authorization',
  'pro_plan_duration_days',
  'pro_third_plan_brand_name',
] as const;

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
    /** §15: prices and duration are NOT decided. */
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
    /** §8 short-lived grant, but the exact TTL was not decided by the owner. */
    viewer_ttl_seconds: null;
  };
  safety: {
    automatic_emergency_detection: false;
    smart_triage: false;
    emergency_connection: false;
    immediate_response_promise: false;
    warning_required_in_request_flow: true;
    /** Exact Persian wording needs legal approval (§9/§15). */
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
  },
};

export const COMMERCE_ADMIN_PERMISSION = 'consultation.commerce.manage';
export const COMMERCE_FINANCE_PERMISSION = 'consultation.finance.manage';
export const COMMERCE_OPS_SERVICE = 'consultation-commerce-ops';

export const TERMINAL_CASE_STATUSES = [
  'completed',
  'cancelled',
  'refunded',
] as const;
export const isTerminalCaseStatus = (status: string): boolean =>
  (TERMINAL_CASE_STATUSES as readonly string[]).includes(status);

/** C-07 option A: a declared but DISABLED doctor service type. */
export const DOCTOR_SERVICE_TYPE_KEY = 'doctor_consultation';
export const DOCTOR_SERVICE_TYPE_DESCRIPTOR = {
  key: DOCTOR_SERVICE_TYPE_KEY,
  enabled: false,
  fee_minor: null,
  in_pro: false,
  reason: 'DOCTOR_FEE_NOT_DECIDED',
} as const;

/** C-01 option A: the owner chose full convergence of the Pro layers. */
export const SUBSCRIPTION_CONVERGENCE = {
  mode: 'converged',
  legacy_501_routes_replaced: true,
  new_admin_namespace_preserved: true,
  owner_decision_date: '2026-11-07',
} as const;
