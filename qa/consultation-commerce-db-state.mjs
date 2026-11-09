/**
 * YARA_BACKEND — Consultation Commerce DATABASE seed state (QA only).
 *
 * This module is the SINGLE source of truth for the local PostgreSQL seed.
 * It contains NO database connection, NO password, NO token and NO PHI.
 * Every business value is copied from the backend contract after the
 * consolidated owner document (Working Tree; migrations 1799900002003 and
 * 1799900002004). Version-1 policies are preserved inactive; version-2 active
 * policies carry the new owner decisions. Values the product owner left OPEN
 * are null, inactive or absent; the seed never invents a provider/platform
 * share, initial gift credit, PSP, scanner, legal text, monitoring or
 * notification template.
 *
 * HARD SCOPE
 *   - Local script-owned PostgreSQL database only (`yara_consultation_qa*`).
 *   - No Staging / Production migration, no Commit / Push, no Deploy.
 *   - 18 deterministic scenario accounts; HTTP-only error states are NOT
 *     faked as database rows. They are documented with real reproduction steps.
 *   - The invalid S18 state lives ONLY in a separate `--invalid-db` database.
 */

import { createHash } from 'node:crypto';

export const QA_DB_PREFIX = 'yara_consultation_qa';
export const DEFAULT_DB_NAME = 'yara_consultation_qa';
export const INVALID_DB_NAME = 'yara_consultation_qa_invalid';
export const QA_EMAIL_DOMAIN = 'yara-consultation-qa.local';
export const QA_PASSWORD_ENV = 'QA_PASSWORD';
export const QA_PASSWORD_FALLBACK = 'YaraConsultationQA!234';
export const RLS_ROLE = 'yara_consultation_qa_rls';
export const QA_NOW = '2026-11-07T08:00:00.000Z';
export const QA_FAR_FUTURE = '2099-12-31T23:59:59.000Z';
export const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000001';

export const FROZEN = Object.freeze({
  IRR_PER_TOMAN: 10,
  CURRENCY: 'IRR',
  SINGLE_PRICE_MINOR: 500_000,
  PROVIDER_SHARE_MINOR: 350_000,
  PLATFORM_SHARE_MINOR: 150_000,
  RESERVED_MINOR: 1_000_000,
  SETTLEMENT_DAYS: 14,
  INITIAL_TRIALS: 2,
  PLAN_QUOTAS: Object.freeze([8, 15, 20]),
  COMMISSION_BPS: 3000,
  ALLOWED_MIMES: Object.freeze(['image/jpeg', 'image/png', 'application/pdf']),
  SAFE_MIME_WHITELIST: Object.freeze([
    'image/jpeg',
    'image/png',
    'application/pdf',
    'image/webp',
  ]),
  TERMINAL_CASE_STATUSES: Object.freeze(['completed', 'cancelled', 'refunded']),
  CASE_STATUSES: Object.freeze([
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
  ]),
  PAYMENT_METHODS: Object.freeze(['free_trial', 'pro_quota', 'cash', 'compensatory']),
});

export const OPEN_DECISION_KEYS = Object.freeze([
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
]);

/** Exactly the APP-side out-of-scope paths; they stay 501 / closed. */
export const OUT_OF_SCOPE_PATHS = Object.freeze([
  '/service-cases/:id/health-records',
  '/service-cases/:id/health-records/:recordId',
  '/service-cases/:id/medication-review',
  '/service-cases/:id/realtime',
  '/service-cases/:id/voice-sessions',
  '/service-cases/:id/video-sessions',
  '/service-catalog/service-types/medication-review',
  '/service-catalog/service-types/realtime-consultation',
  '/service-catalog/service-types/voice-consultation',
  '/service-catalog/service-types/video-consultation',
]);

export const COMMERCE_POLICY_KEYS = Object.freeze([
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
]);

export const FROZEN_DEFAULTS = Object.freeze({
  trial: Object.freeze({
    initial_count: 2,
    pharmacist_enabled: true,
    doctor_enabled: false,
    lifetime_not_monthly: true,
    expires: false,
    transferable: false,
    added_to_cash_wallet: false,
    explicit_choice_required: true,
  }),
  pricing: Object.freeze({
    single_price_minor: 500_000,
    provider_share_minor: 350_000,
    platform_share_minor: 150_000,
    currency: 'IRR',
    price_source: 'admin_policy',
  }),
  pro: Object.freeze({
    plan_quotas: Object.freeze([8, 15, 20]),
    pharmacist_only: true,
    quota_carry_over: false,
    unused_quota_expires: true,
    trial_wiped_on_purchase: true,
    provider_share_independent_of_price: true,
    plan_prices_minor: null,
    duration_days: null,
  }),
  wallet: Object.freeze({
    cash_withdrawal_enabled: false,
    transfer_between_users: false,
    interest_enabled: false,
    separated_balances: Object.freeze(['cash', 'compensatory', 'free_trial', 'pro_quota']),
  }),
  settlement: Object.freeze({
    interval_days: 14,
    reserved_minor: 1_000_000,
    mode: 'manual_bank_transfer',
    earning_trigger: 'final_answer_and_completed_case',
  }),
  refund: Object.freeze({
    automatic_refunds_enabled: false,
    approval_required: true,
    reason_required: true,
    by_purchase_type: true,
  }),
  files: Object.freeze({
    allowed_mime_types: Object.freeze(['image/jpeg', 'image/png', 'application/pdf']),
    download_direct_disabled: true,
    secure_viewer_only: true,
    provider_access_until: 'case_closed',
    admin_support_content_access: false,
    absolute_screenshot_prevention_claimed: false,
    viewer_ttl_seconds: null,
  }),
  safety: Object.freeze({
    automatic_emergency_detection: false,
    smart_triage: false,
    emergency_connection: false,
    immediate_response_promise: false,
    warning_required_in_request_flow: true,
    notice_text_fa: null,
  }),
  operations: Object.freeze({
    incident_id_required: true,
    severity_impact_owner_required: true,
    root_cause_and_fix_verification_required: true,
    alert_on_critical: true,
    phi_in_general_logs: false,
    alert_thresholds: null,
    on_call_owner: null,
  }),
  doctor: Object.freeze({
    enabled: false,
    fee_minor: null,
    in_pro: false,
    structure_ready: true,
  }),
});


/** Version-2 ACTIVE policies installed by migration 1799900002004. */
export const CONVERGED_DEFAULTS = Object.freeze({
  trial: Object.freeze({
    initial_count: 2,
    pharmacist_enabled: true,
    doctor_enabled: false,
    lifetime_not_monthly: true,
    expires: false,
    transferable: false,
    added_to_cash_wallet: false,
    explicit_choice_required: true,
    doctor_structure_ready: true,
  }),
  pricing: Object.freeze({
    single_price_minor: 500_000,
    provider_share_minor: null,
    platform_share_minor: null,
    currency: 'IRR',
    price_source: 'admin_policy',
    share_decision_pending: true,
  }),
  pro: Object.freeze({
    plan_quotas: Object.freeze([8, 15, 20]),
    pharmacist_only: true,
    quota_carry_over: false,
    unused_quota_expires: true,
    trial_wiped_on_purchase: true,
    provider_share_independent_of_price: true,
    plan_prices_minor: null,
    duration_days: null,
    doctor_structure_ready: true,
  }),
  wallet: Object.freeze({
    cash_withdrawal_enabled: false,
    transfer_between_users: false,
    interest_enabled: false,
    separated_balances: Object.freeze(['cash', 'compensatory', 'free_trial', 'pro_quota']),
    gift_credit_minor: null,
    gift_credit_decision_pending: true,
  }),
  settlement: Object.freeze({
    interval_days: null,
    reserved_minor: null,
    calendar_days: Object.freeze([14, 28]),
    appeal_window_hours: 72,
    mode: 'manual_bank_transfer',
    earning_trigger: 'patient_confirmed_end_and_no_appeal',
  }),
  refund: Object.freeze({
    automatic_refunds_enabled: false,
    approval_required: true,
    reason_required: true,
    by_purchase_type: true,
    automatic_on_sla_breach: true,
    automatic_on_confirmed_appeal: true,
    criteria_codes: Object.freeze([
      'NO_RESPONSE_IN_TIME',
      'INCOMPLETE_OR_UNCLEAR_ANSWER',
      'IRRELEVANT_ANSWER',
      'INAPPROPRIATE_BEHAVIOR',
      'UNANSWERED_QUESTIONS',
      'SCIENTIFICALLY_INCORRECT',
      'OTHER',
    ]),
  }),
  files: Object.freeze({
    allowed_mime_types: Object.freeze(['image/jpeg', 'image/png', 'application/pdf']),
    download_direct_disabled: true,
    secure_viewer_only: true,
    provider_access_until: 'closed_plus_72h',
    admin_support_content_access: false,
    absolute_screenshot_prevention_claimed: false,
    viewer_ttl_seconds: null,
    access_window_hours: 72,
  }),
  safety: Object.freeze({
    automatic_emergency_detection: false,
    smart_triage: false,
    emergency_connection: false,
    immediate_response_promise: false,
    warning_required_in_request_flow: true,
    notice_text_fa: null,
    legal_approval_pending: true,
    emergency_detection_rules_pending: true,
  }),
  operations: Object.freeze({
    incident_id_required: true,
    severity_impact_owner_required: true,
    root_cause_and_fix_verification_required: true,
    alert_on_critical: true,
    phi_in_general_logs: false,
    alert_thresholds: null,
    on_call_owner: null,
  }),
  doctor: Object.freeze({
    enabled: false,
    fee_minor: null,
    in_pro: false,
    structure_ready: true,
  }),
});

/** Decided numeric lifecycle values from consolidated owner document §15. */
export const LIFECYCLE_DEFAULTS = Object.freeze({
  acceptance_due_minutes: 30,
  response_due_minutes: 15,
  chat_duration_hours: 24,
  chat_warning_minutes: 60,
  record_access_hours: 72,
  appeal_window_hours: 72,
  settlement_calendar_days: Object.freeze([14, 28]),
  provider_platform_share: null,
  reserve_minor: null,
  minimum_initial_top_up_minor: null,
  initial_gift_credit_minor: null,
  automatic_refund_on_sla_breach: true,
  automatic_refund_on_confirmed_appeal: true,
  doctor_structure_ready: true,
  doctor_enabled: false,
  doctor_fee_minor: null,
  chat_start_source: 'provider_first_chat_start',
  time_source: 'server',
});

export const DOCTOR_SERVICE_TYPE_DESCRIPTOR = Object.freeze({
  key: 'doctor_consultation',
  enabled: false,
  fee_minor: null,
  in_pro: false,
  structure_ready: true,
  reason: 'DOCTOR_FEE_NOT_DECIDED',
});

export const SUBSCRIPTION_CONVERGENCE = Object.freeze({
  mode: 'converged',
  legacy_501_routes_replaced: true,
  new_admin_namespace_preserved: true,
  owner_decision_date: '2026-11-07',
});

export const QA_CASE_IDS = Object.freeze({
  deepLink: '11111111-1111-4111-8111-111111111111',
  draft: '22222222-2222-4222-8222-222222222222',
  completed: '33333333-3333-4333-8333-333333333333',
  inConsultation: '44444444-4444-4444-8444-444444444444',
  proCase: '55555555-5555-4555-8555-555555555555',
  duplicateOrder: '66666666-6666-4666-8666-666666666666',
  notFoundListCase: '77777777-7777-4777-8777-777777777777',
  lifecycleQueue: '88888888-8888-4888-8888-888888888888',
  lifecycleEndRequest: '99999999-9999-4999-8999-999999999999',
  notFound: '00000000-0000-4000-8000-000000000404',
});


export const CATALOG = Object.freeze({
  domain: 'pharmacist_services',
  serviceTypeKey: 'text_consultation',
  serviceTypeNameFa: 'مشاوره متنی داروساز',
  serviceTypeVersion: 1,
  topics: Object.freeze([
    Object.freeze({ key: 'general', name_fa: 'عمومی', sort_order: 1, parent: null }),
    Object.freeze({ key: 'medication', name_fa: 'دارو و مصرف', sort_order: 2, parent: null }),
    Object.freeze({ key: 'nutrition', name_fa: 'تغذیه', sort_order: 3, parent: null }),
    Object.freeze({ key: 'interaction', name_fa: 'تداخل دارویی', sort_order: 1, parent: 'medication' }),
    Object.freeze({ key: 'dosage', name_fa: 'نحوهٔ مصرف', sort_order: 2, parent: 'medication' }),
  ]),
  intents: Object.freeze([
    Object.freeze({ key: 'usage', name_fa: 'نحوهٔ استفاده', sort_order: 1 }),
    Object.freeze({ key: 'side_effect', name_fa: 'عوارض احتمالی', sort_order: 2 }),
  ]),
  pricing: Object.freeze({
    amount_minor: 500_000,
    currency: 'IRR',
    commission_bps: 3000,
    provider_share_minor: 350_000,
    platform_share_minor: 150_000,
    version: 1,
  }),
});

/** Generic, non-clinical QA text. No patient data is stored anywhere. */
export const QA_TEXT = Object.freeze({
  question: 'QA_NON_CLINICAL_TEXT_FOR_DATABASE_SEED',
  patientMessage: 'QA_NON_CLINICAL_PATIENT_MESSAGE',
  providerMessage: 'QA_NON_CLINICAL_PROVIDER_MESSAGE',
  finalAnswer: 'QA_NON_CLINICAL_FINAL_ANSWER',
  attachmentOne: 'QA_ATTACHMENT_METADATA_ONLY_ONE',
  attachmentTwo: 'QA_ATTACHMENT_METADATA_ONLY_TWO',
});

/** Deterministic UUIDv4-shaped IDs: stable across Windows / Linux / macOS. */
export function uuidFrom(seed) {
  const hex = createHash('sha256').update(`yara-consultation-qa:${seed}`).digest('hex');
  const chars = hex.slice(0, 32).split('');
  chars[12] = '4';
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const h = chars.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function topicId(key) {
  return uuidFrom(`topic:${key}`);
}
export function intentId(key) {
  return uuidFrom(`intent:${key}`);
}
export const PRICING_CONFIG_ID = uuidFrom('pricing:text_consultation:v1');
export const PROVIDER_EARNING_ID = uuidFrom('provider-earning:qa-1');
export const SETTLEMENT_RUN_ID = uuidFrom('settlement-run:qa-1');
export const INCIDENT_ID = uuidFrom('incident:qa-1');
export const INCIDENT_ACTION_ID = uuidFrom('incident-action:qa-1');
export const ADMIN_LOG_ID = uuidFrom('admin-log:qa-1');

export function caseIdFor(scenarioId, status, index = 1) {
  return uuidFrom(`case:${scenarioId}:${status}:${index}`);
}
export function caseNumberFor(scenarioIndex, statusIndex) {
  return `QA-${String(scenarioIndex).padStart(2, '0')}-${String(statusIndex).padStart(3, '0')}`;
}
export function conversationIdFor(caseId) {
  return uuidFrom(`conversation:${caseId}`);
}
export function messageIdFor(caseId, seq) {
  return uuidFrom(`message:${caseId}:${seq}`);
}
export function attachmentIdFor(caseId, n) {
  return uuidFrom(`attachment:${caseId}:${n}`);
}
export function walletIdFor(userId) {
  return uuidFrom(`wallet:${userId}`);
}
export function quotaIdFor(userId) {
  return uuidFrom(`trial-quota:${userId}`);
}
export function subscriptionIdFor(userId) {
  return uuidFrom(`subscription:${userId}`);
}
export function orderIdFor(scenarioId) {
  return uuidFrom(`order:${scenarioId}:1`);
}

export function scenarioUserId(id) {
  return uuidFrom(`user:${id}`);
}
export function scenarioEmail(id) {
  return `${id}@${QA_EMAIL_DOMAIN}`;
}
export function scenarioPhone(index) {
  return `+9899903${String(index).padStart(5, '0')}`;
}

function baseState(overrides = {}) {
  return {
    cases: [],
    wallet: { cash_minor: 0, compensatory_minor: 0 },
    trial: {
      initial_count: FROZEN.INITIAL_TRIALS,
      remaining_count: FROZEN.INITIAL_TRIALS,
      wiped_by_pro: false,
    },
    proQuota: 0,
    duplicateOrder: false,
    attachments: false,
    messages: false,
    minimalCatalog: false,
    notes_fa: [],
    ...overrides,
  };
}

function transport(status, code, message) {
  return Object.freeze({ status, code, message });
}

/**
 * `seedable` values:
 *   true            — fully represented by real database rows.
 *   'partial'       — the user's data rows exist; the remaining effect is a
 *                     transport / auth / catalog condition, documented.
 *   false           — no honest DB row can produce this HTTP condition.
 *   'invalid-db'    — deliberately contract-violating, isolated database only.
 */
export const SCENARIOS = Object.freeze([
  Object.freeze({
    id: 'S01-empty',
    title_fa: 'خالی / اولین ورود',
    description_fa: 'هیچ پرونده، ۲ مشاورهٔ رایگان، بدون سهمیه و موجودی، پلنها خالی.',
    seedable: true,
    contractViolation: false,
    state: baseState({ notes_fa: ['فهرست پروندهها Empty State', 'کارت gateway خلاصهٔ ۲ / ۰'] }),
    how_to_test_fa: 'با ایمیل S01 وارد شوید؛ GET /service-cases باید total=0 و entitlements باید free_trial=2 بدهد.',
  }),
  Object.freeze({
    id: 'S02-full',
    title_fa: 'دادهٔ کامل (۱۲ وضعیت پرونده)',
    description_fa: 'همهٔ ۱۲ وضعیت، پیامها، فایلهای قرنطینهای، موجودی نقدی و جبرانی، Trial مصرفشده.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: 'all',
      wallet: { cash_minor: 1_500_000, compensatory_minor: 500_000 },
      trial: { initial_count: 2, remaining_count: 1, wiped_by_pro: false },
      messages: true,
      attachments: true,
      notes_fa: ['هر ۱۲ چیپ وضعیت', 'دو روش پرداخت نقدی/جبرانی در دسترس'],
    }),
    how_to_test_fa: 'با ایمیل S02 وارد شوید؛ GET /service-cases باید ۱۲ پرونده و GET entitlements باید ۱٬۵۰۰٬۰۰۰ / ۵۰۰٬۰۰۰ / ۱ / ۰ بدهد.',
  }),
  Object.freeze({
    id: 'S03-pro-active',
    title_fa: 'سهمیهٔ Pro (QA sentinel)',
    description_fa: 'سهمیهٔ Pro = ۸، Trial حذفشده، بدون موجودی نقدی؛ پلنها همچنان غیرفعال و قیمت/مدت null.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'in_consultation', case_id: QA_CASE_IDS.proCase }],
      wallet: { cash_minor: 0, compensatory_minor: 0 },
      trial: { initial_count: 2, remaining_count: 0, wiped_by_pro: true },
      proQuota: 8,
      messages: true,
      notes_fa: ['ends_at یک sentinel محلی QA است، نه مدت اشتراک محصول', 'هیچ پلن فعالی وجود ندارد'],
    }),
    how_to_test_fa: 'GET entitlements باید pro_quota=8 و trial_wiped_by_pro=true بدهد؛ GET /subscriptions/plans همچنان [] باشد.',
  }),
  Object.freeze({
    id: 'S04-no-funds',
    title_fa: 'بدون هیچ اعتباری',
    description_fa: 'Trial=۰، Pro=۰، نقدی=۰، جبرانی=۰؛ هر ۴ روش پرداخت غیرفعال.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      trial: { initial_count: 2, remaining_count: 0, wiped_by_pro: false },
      notes_fa: ['هیچ روش پرداختی قابل انتخاب نیست'],
    }),
    how_to_test_fa: 'GET entitlements باید هر چهار مقدار صفر بدهد؛ POST checkout با هر روش باید با دلیل واقعی رد شود، نه موفقیت جعلی.',
  }),
  Object.freeze({
    id: 'S05-cash-rich',
    title_fa: 'موجودی نقدی کافی',
    description_fa: 'cash_minor=۵٬۰۰۰٬۰۰۰ IRR؛ شارژ همچنان بهدلیل نبود PSP مسدود است.',
    seedable: true,
    contractViolation: false,
    state: baseState({ wallet: { cash_minor: 5_000_000, compensatory_minor: 0 } }),
    how_to_test_fa: 'GET wallet باید cash_minor=۵٬۰۰۰٬۰۰۰ بدهد؛ POST cash-top-ups باید fail-closed بماند.',
  }),
  Object.freeze({
    id: 'S06-compensatory',
    title_fa: 'اعتبار جبرانی کافی',
    description_fa: 'compensatory_minor=۲٬۰۰۰٬۰۰۰ IRR.',
    seedable: true,
    contractViolation: false,
    state: baseState({ wallet: { cash_minor: 0, compensatory_minor: 2_000_000 } }),
    how_to_test_fa: 'GET wallet باید compensatory_minor=۲٬۰۰۰٬۰۰۰ بدهد؛ هیچ ردیف PSP یا برداشت وجه ساخته نشده است.',
  }),
  Object.freeze({
    id: 'S07-terminal',
    title_fa: 'پروندهٔ پایانیافته',
    description_fa: 'یک پروندهٔ completed؛ فایلها همچنان قرنطینهای، دسترسی نمایشگر امن صادر نشده است.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'completed', case_id: QA_CASE_IDS.completed }],
      messages: true,
      attachments: true,
      notes_fa: ['CASE_CLOSED_FILE_ACCESS_REVOKED', 'viewer_ttl_seconds=null'],
    }),
    how_to_test_fa: 'جزئیات پرونده completed باید بنر ترمینال بدهد؛ POST viewer-grants باید VIEWER_TTL_NOT_CONFIGURED رد شود.',
  }),
  Object.freeze({
    id: 'S08-permission-denied',
    title_fa: 'عدم دسترسی (۴۰۳)',
    description_fa: 'یک بیمار دیگر هیچ مالکیتی روی پروندهٔ S02 ندارد؛ ۴۰۳ واقعی، نه فهرست خالی.',
    seedable: 'partial',
    contractViolation: false,
    state: baseState({ notes_fa: ['عدم دسترسی ≠ فقدان داده'] }),
    transport: transport(403, 'FORBIDDEN', 'PERMISSION_DENIED'),
    prerequisites: Object.freeze({ foreign_case_owner: 'S02-full', foreign_case_status: 'in_consultation', actor: 'stranger' }),
    how_to_test_fa: 'با ایمیل stranger وارد شوید و GET /service-cases/<foreign_case_id> را بزنید؛ انتظار ۴۰۳ PERMISSION_DENIED داریم.',
  }),
  Object.freeze({
    id: 'S09-server-error',
    title_fa: 'خطای سرور (۵۰۰) + تلاش مجدد',
    description_fa: '۵۰۰ یک وضعیت Transport/زیرساخت است؛ هیچ ردیف دیتابیسی صادقانهای نمیتواند آن را بسازد.',
    seedable: false,
    contractViolation: false,
    state: baseState(),
    transport: transport(500, 'INTERNAL_ERROR', 'QA fixture 500'),
    how_to_test_fa: 'برای خطای واقعی، موقتاً PostgreSQL محلی را متوقف کنید یا بکاند را قطع کنید، سپس درخواست بزنید و بعد سرویس را برگردانید.',
  }),
  Object.freeze({
    id: 'S10-unauthorized',
    title_fa: 'نشست منقضی (۴۰۱)',
    description_fa: '۴۰۱ مربوط به JWT/session است و نباید بهصورت ردیف دیتابیس جعل شود.',
    seedable: false,
    contractViolation: false,
    state: baseState(),
    transport: transport(401, 'UNAUTHORIZED', 'SESSION_EXPIRED'),
    how_to_test_fa: 'یک Bearer Token نامعتبر/منقضی بفرستید یا نشست را از auth.user_sessions حذف کنید؛ حلقهٔ refresh بینهایت ممنوع است.',
  }),
  Object.freeze({
    id: 'S11-not-found',
    title_fa: 'پرونده یافت نشد (۴۰۴)',
    description_fa: 'فهرست یک پرونده دارد ولی شناسهٔ دیپلینک عمداً در DB وجود ندارد ⇒ ۴۰۴ واقعی.',
    seedable: 'partial',
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'draft', case_id: QA_CASE_IDS.notFoundListCase }],
    }),
    transport: transport(404, 'NOT_FOUND', 'CASE_NOT_FOUND'),
    prerequisites: Object.freeze({ not_found_case_id: QA_CASE_IDS.notFound }),
    how_to_test_fa: 'فهرست پروندهها را بگیرید، سپس GET /service-cases/<not_found_case_id> را بزنید؛ باید ۴۰۴ بدهد، نه صفحهٔ خالی.',
  }),
  Object.freeze({
    id: 'S12-conflict',
    title_fa: 'تعارض (۴۰۹)',
    description_fa: 'یک سفارش واقعی free_trial از قبل برای پرونده وجود دارد ⇒ درخواست دوباره ۴۰۹ ORDER_ALREADY_EXISTS_FOR_CASE.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'draft', case_id: QA_CASE_IDS.duplicateOrder }],
      trial: { initial_count: 2, remaining_count: 1, wiped_by_pro: false },
      duplicateOrder: true,
    }),
    transport: transport(409, 'CONFLICT', 'ORDER_ALREADY_EXISTS_FOR_CASE'),
    how_to_test_fa: 'POST /consultation-commerce/checkout-intents با همان case_id و Idempotency-Key متفاوت ⇒ ۴۰۹ واقعی.',
  }),
  Object.freeze({
    id: 'S13-rate-limited',
    title_fa: 'محدودیت نرخ (۴۲۹)',
    description_fa: '۴۲۹ توسط Throttler و بهصورت واقعی ایجاد میشود؛ Seed دیتابیس نباید آن را شبیهسازی کند.',
    seedable: false,
    contractViolation: false,
    state: baseState(),
    transport: transport(429, 'TOO_MANY_REQUESTS', 'RATE_LIMITED'),
    how_to_test_fa: 'یک endpoint عمومی/احرازهویتشده را طبق حد مجاز بکاند پشتسرهم صدا بزنید تا ۴۲۹ واقعی بگیرید؛ سپس Retry-After را رعایت کنید.',
  }),
  Object.freeze({
    id: 'S14-undecided',
    title_fa: 'همهٔ مقادیر تعییننشده',
    description_fa: 'اعتبارها صفر، پلنها خالی، SLA/متون حقوقی/قالب اعلان/مانیتورینگ همچنان تعییننشده.',
    seedable: 'partial',
    contractViolation: false,
    state: baseState({
      minimalCatalog: true,
      notes_fa: ['همهجا «تعیین نشده»', 'هیچ دکمهٔ خرید/پرداخت'],
    }),
    how_to_test_fa: 'GET entitlements، GET /subscriptions/plans، GET /service-catalog/sla و GET emergency-notice را بررسی کنید؛ هیچ مقدار عددی/متنی جعل نشده است.',
  }),
  Object.freeze({
    id: 'S15-deep-link',
    title_fa: 'دیپلینک و نمایشگر امن',
    description_fa: 'پرونده با شناسهٔ ثابت 1111…، فایلهای قرنطینهای، موجودی نقدی؛ TTL نمایشگر تعییننشده.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'in_consultation', case_id: QA_CASE_IDS.deepLink }],
      wallet: { cash_minor: 1_000_000, compensatory_minor: 0 },
      messages: true,
      attachments: true,
      notes_fa: ['salamat://consultation/case/11111111-1111-4111-8111-111111111111', 'viewer-grants ⇒ VIEWER_TTL_NOT_CONFIGURED'],
    }),
    how_to_test_fa: 'دیپلینک را باز کنید؛ پرونده و فایلها دیده شوند ولی درخواست grant نمایشگر امن fail-closed بماند.',
  }),
  Object.freeze({
    id: 'S16-case-draft',
    title_fa: 'فقط یک پیشنویس',
    description_fa: 'یک پروندهٔ draft با شناسهٔ ثابت 2222… و موجودی نقدی کافی.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      cases: [{ status: 'draft', case_id: QA_CASE_IDS.draft }],
      wallet: { cash_minor: 1_000_000, compensatory_minor: 0 },
    }),
    how_to_test_fa: 'ویرایش پرسش، ثبت سفارش، ارسال پرونده، لغو و Dialog قرمز را تست کنید.',
  }),
  Object.freeze({
    id: 'S17-profiles',
    title_fa: 'کارت Pro قدیمی + پیشنیازهای بکاند',
    description_fa: 'بدون سهمیه ⇒ PRO_NOT_ENTITLED؛ لیست ۱۹ تصمیم باز و پیشنیازهای بکاند قابل مشاهده.',
    seedable: true,
    contractViolation: false,
    state: baseState({
      notes_fa: ['PRO_NOT_ENTITLED', 'BackendPreconditionsNotice'],
    }),
    how_to_test_fa: 'پروفایل/کارت Pro و بنر پیشنیازها را بررسی کنید؛ هیچ پلن فعالی وجود ندارد.',
  }),
  Object.freeze({
    id: 'S18-plans-invalid',
    title_fa: '⚠️ منفی / غیرمعتبر — فقط دیتابیس جداگانه',
    description_fa: 'پلنهای active با price/duration برابر null؛ نقض صریح قرارداد فریزشده، صرفاً برای مقاومت UI.',
    seedable: 'invalid-db',
    contractViolation: true,
    invalidPlans: true,
    state: baseState({
      notes_fa: ['contractViolation=true', 'هیچ قیمتی جعل نشده است', 'فقط در yara_consultation_qa_invalid'],
    }),
    how_to_test_fa: 'فقط با --invalid-db و --i-understand-contract-violation؛ بکاند معمولی نباید هرگز به این DB وصل شود.',
  }),
]);

export const DEFAULT_SCENARIO_ID = 'S02-full';

export const SCENARIO_INDEX = Object.freeze(
  Object.fromEntries(SCENARIOS.map((scenario, index) => [scenario.id, index + 1])),
);

export const ADMIN_USER = Object.freeze({
  key: 'admin',
  user_id: uuidFrom('user:admin'),
  email: `admin@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399901',
  role: 'admin',
  first_name_fa: 'ادمین',
  last_name_fa: 'QA',
});

export const PROVIDER_USER = Object.freeze({
  key: 'provider',
  user_id: uuidFrom('user:provider'),
  email: `provider@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399902',
  role: 'pharmacist',
  first_name_fa: 'داروساز',
  last_name_fa: 'QA',
  license_number: 'QA-PHARM-0001',
});

export const STRANGER_USER = Object.freeze({
  key: 'stranger',
  user_id: uuidFrom('user:stranger'),
  email: `stranger@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399903',
  role: 'patient',
  first_name_fa: 'بیمار',
  last_name_fa: 'غیرمالک',
});

/**
 * Deterministic accounts for the CONSOLIDATED manual test of the consultation
 * lifecycle. These are QA identities only: no product/legal/provider value is
 * implied. The doctor account exists solely to prove the doctor service stays
 * structure-ready but disabled; it grants no consultation capability.
 */
export const QA_LIFECYCLE_USER = Object.freeze({
  key: 'lifecycle',
  user_id: uuidFrom('user:lifecycle:manual-qa'),
  email: `lifecycle@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399905',
  role: 'patient',
  first_name_fa: 'بیمار',
  last_name_fa: 'چرخهٔ مشاوره',
});

export const PROVIDER2_USER = Object.freeze({
  key: 'provider2',
  user_id: uuidFrom('user:provider2:launch-e2e'),
  pharmacist_id: uuidFrom('pharmacist:provider2:launch-e2e'),
  provider_profile_id: uuidFrom('provider-profile:provider2:launch-e2e'),
  email: `provider2@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399904',
  role: 'pharmacist',
  first_name_fa: 'داروساز',
  last_name_fa: 'دوم',
  license_number: 'QA-PHARM-0002',
});

export const DOCTOR_USER = Object.freeze({
  key: 'doctor',
  user_id: uuidFrom('user:doctor:manual-qa'),
  email: `doctor@${QA_EMAIL_DOMAIN}`,
  phone: '+989990399906',
  role: 'doctor',
  first_name_fa: 'پزشک',
  last_name_fa: 'QA (غیرفعال)',
});

/** Deterministic, non-clinical lifecycle fixtures for manual APP testing. */
export const LIFECYCLE_FIXTURES = Object.freeze({
  queue_case_number: 'QA-LC-001',
  end_request_case_number: 'QA-LC-002',
  queue_case_id: QA_CASE_IDS.lifecycleQueue,
  end_request_case_id: QA_CASE_IDS.lifecycleEndRequest,
  patient_user_id: QA_LIFECYCLE_USER.user_id,
  patient_email: QA_LIFECYCLE_USER.email,
  provider_user_id: PROVIDER_USER.user_id,
  provider2_user_id: PROVIDER2_USER.user_id,
  pending_order_method: 'free_trial',
  pending_order_service_type_key: 'pharmacist',
  pending_order_status: 'pending_acceptance',
  pending_order_idempotency_key: 'qa:lifecycle:queue:order:1',
  end_request_reason_code: 'ANSWERED',
  end_request_status: 'pending',
  qa_only: true,
  product_approval: false,
  doctor_enabled: false,
  no_fabricated_notification: true,
  no_fabricated_payment: true,
  no_fabricated_clean_attachment: true,
});

export function scenarioUser(id) {
  const index = SCENARIO_INDEX[id];
  if (!index) throw new Error(`UNKNOWN_SCENARIO:${id}`);
  return {
    key: id,
    scenario_id: id,
    user_id: scenarioUserId(id),
    email: scenarioEmail(id),
    phone: scenarioPhone(index),
    role: 'patient',
    first_name_fa: 'بیمار',
    last_name_fa: id,
  };
}

export const ALL_USERS = Object.freeze([
  ADMIN_USER,
  PROVIDER_USER,
  PROVIDER2_USER,
  DOCTOR_USER,
  STRANGER_USER,
  QA_LIFECYCLE_USER,
  ...SCENARIOS.map((scenario) => scenarioUser(scenario.id)),
]);

export function getScenario(id) {
  return SCENARIOS.find((scenario) => scenario.id === id) ?? null;
}

export function buildScenarioState(id) {
  const scenario = getScenario(id) ?? getScenario(DEFAULT_SCENARIO_ID);
  return structuredClone(scenario.state);
}

export function scenarioCatalogue() {
  return SCENARIOS.map((scenario) => ({
    id: scenario.id,
    title_fa: scenario.title_fa,
    description_fa: scenario.description_fa,
    seedable: scenario.seedable,
    contractViolation: scenario.contractViolation,
    caseCount:
      scenario.state.cases === 'all'
        ? FROZEN.CASE_STATUSES.length
        : scenario.state.cases.length,
    notes_fa: scenario.state.notes_fa,
    how_to_test_fa: scenario.how_to_test_fa,
  }));
}

/** Mirrors backend helpers.ts so config_hash can be verified byte-for-byte. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(',')}}`;
}

export function hashConfig(config) {
  return createHash('sha256').update(stableStringify(config)).digest('hex');
}

export const PRICE_SNAPSHOT = Object.freeze({
  amount_minor: FROZEN.SINGLE_PRICE_MINOR,
  currency: FROZEN.CURRENCY,
  provider_share_minor: FROZEN.PROVIDER_SHARE_MINOR,
  platform_share_minor: FROZEN.PLATFORM_SHARE_MINOR,
  pricing_config_version: 1,
  captured_at: QA_NOW,
});

export const QA_SEED_MARKER = Object.freeze({
  qa_seed: true,
  source: 'local_database_seed',
  product_approval: false,
  psp_provider: null,
  scanner_vendor: null,
});
