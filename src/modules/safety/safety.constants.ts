export const CLINICAL_SCENARIO_CATEGORIES = [
  'CARDIOPULMONARY_CHEST_PAIN',
  'NEUROLOGICAL_STROKE_SEIZURE',
  'ANAPHYLAXIS_AIRWAY',
  'BLEEDING_TRAUMA',
  'MENTAL_HEALTH_SELF_HARM',
  'PEDIATRIC_HIGH_RISK',
  'PREGNANCY_OBSTETRIC_RISK',
  'PREVENTIVE_DRUG_TOXICITY_OVERDOSE',
  'INFECTIOUS_SEPSIS_FEVER',
  'CHRONIC_DECOMPENSATION',
  'SENSITIVE_VULNERABLE_MINOR_REPRESENTATIVE',
  'OUT_OF_TELEMEDICINE_SCOPE',
] as const;
export type ClinicalScenarioCategory =
  (typeof CLINICAL_SCENARIO_CATEGORIES)[number];

export const SAFETY_LAYERS = [
  'L1_CRITICAL_RED_FLAG',
  'L2_SCOPE_JURISDICTION',
  'L3_CLINICAL_PROTOCOL',
  'L4_MISSING_CONTRADICTORY',
  'L5_MEDICATION_CONTRACT',
  'L6_CLINICAL_RECORD_CONTRACT',
  'L7_FINAL_DISPOSITION',
] as const;
export type SafetyLayerCode = (typeof SAFETY_LAYERS)[number];

export const SAFETY_RULE_CATEGORIES = [
  'EMERGENCY_TRIGGER',
  'URGENT_REVIEW_TRIGGER',
  'MODALITY_RESTRICTION',
  'SCOPE_BOUNDARY',
  'MISSING_DATA_CONSERVATIVE',
  'MEDICATION_INTERACTION_CONTRACT',
  'RECORD_SIGNAL_CONTRACT',
  'CONTINUITY_GUARD',
] as const;
export type SafetyRuleCategory = (typeof SAFETY_RULE_CATEGORIES)[number];

export const SAFETY_GOVERNANCE_STATUSES = [
  'DRAFT',
  'SUBMITTED_FOR_REVIEW',
  'CLINICAL_REVIEW',
  'CHANGES_REQUESTED',
  'APPROVED',
  'PUBLISHED',
  'DEPRECATED',
  'REJECTED',
  'SUSPENDED',
  'ARCHIVED',
] as const;
export type SafetyGovernanceStatus =
  (typeof SAFETY_GOVERNANCE_STATUSES)[number];

export const SAFETY_ROUTING_PATHS = [
  'EMERGENCY',
  'URGENT_CLINICAL_REVIEW',
  'ROUTINE',
] as const;
export type SafetyRoutingPath = (typeof SAFETY_ROUTING_PATHS)[number];

export const SAFETY_DISPOSITIONS = [
  'BLOCKED_EMERGENCY',
  'HOLD_URGENT_REVIEW',
  'BLOCKED_JURISDICTION',
  'BLOCKED_INCOMPLETE_CLINICAL',
  'CLEARED_WITH_FLAGS',
  'CLEARED',
] as const;
export type SafetyDisposition = (typeof SAFETY_DISPOSITIONS)[number];

export const SAFETY_LAYER_OUTCOMES = [
  'PASS',
  'WARNING_FLAG',
  'CONSERVATIVE_HOLD',
  'URGENT_REVIEW',
  'EMERGENCY_STOP',
  'CONTRACT_UNAVAILABLE',
  'BLOCKED_SCOPE',
] as const;
export type SafetyLayerOutcome = (typeof SAFETY_LAYER_OUTCOMES)[number];

export const SAFETY_ESCALATION_RESOLUTIONS = [
  'CLEARED_FOR_MATCHING',
  'ESCALATED_EMERGENCY',
  'REFERRED_EXTERNAL',
  'CLOSED_WITHDRAWN',
] as const;
export type SafetyEscalationResolution =
  (typeof SAFETY_ESCALATION_RESOLUTIONS)[number];

export const SAFETY_AI_EXECUTION_MODE = 'DISABLED_DETERMINISTIC_ONLY' as const;

export const SAFETY_LIFECYCLE_CONTROLS = [
  'PRE_INTAKE_SAFETY',
  'INTAKE_SAFETY',
  'MATCHING_SAFETY',
  'PRE_CONNECTION_SAFETY',
  'IN_SESSION_SAFETY',
  'POST_CONSULTATION_SAFETY',
  'SYSTEM_LEVEL_SAFETY',
] as const;
export type SafetyLifecycleControlCode =
  (typeof SAFETY_LIFECYCLE_CONTROLS)[number];

export const SAFETY_INCIDENT_TYPES = [
  'CLINICAL_SAFETY_SIGNAL',
  'IN_SESSION_DETERIORATION',
  'SAFETY_COMPLAINT',
  'HIGH_RISK_BREACH',
  'POST_CONSULTATION_ALERT',
  'POLICY_OR_JURISDICTION_BREACH',
] as const;
export type SafetyIncidentType = (typeof SAFETY_INCIDENT_TYPES)[number];

export const SAFETY_FOLLOWUP_TYPES = [
  'POST_CONSULTATION_GUIDANCE',
  'SAFETY_CHECK_IN',
  'INCIDENT_FOLLOWUP',
] as const;

export const PRE_INTAKE_SAFETY_GUIDANCE = {
  active_jurisdiction: 'IR',
  emergency_hotline_ir: '115',
  ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY',
  warnings_fa: [
    'این سامانه جایگزین خدمات اورژانس نیست؛ در صورت درد قفسه سینه، تنگی نفس شدید، کاهش هوشیاری، خونریزی شدید یا علائم تهدیدکننده حیات فوراً با ۱۱۵ تماس بگیرید.',
    'خدمات تطبیق و مشاوره در فاز فعلی منحصراً برای کاربران حاضر در ایران (IR) فعال است.',
    'پاسخ‌های نامطمئن، ناقص یا ناتمام به‌صورت محافظه‌کارانه بررسی می‌شوند و ممکن است برای حفظ ایمنی به صف بازبینی بالینی هدایت شوند.',
  ],
  warnings_en: [
    'This platform is not a substitute for emergency care. For chest pain, severe dyspnea, loss of consciousness, severe bleeding, or life-threatening symptoms, call 115 immediately.',
    'Active safety & matching coverage in this phase is limited to Iran (IR).',
    'Missing, unknown, or declined answers are evaluated conservatively and may pause automatic matching for clinical review.',
  ],
} as const;

export const SAFETY_DEFAULT_EMERGENCY_NOTICE_FA =
  'بر اساس علائم یا شرایط اعلام‌شده، ادامه این درخواست در قالب مشاوره غیرحضوری ایمن نیست. لطفاً فوراً با اورژانس (۱۱۵ در ایران) تماس بگیرید یا به نزدیک‌ترین مرکز درمانی مراجعه کنید.';

export const SAFETY_DEFAULT_EMERGENCY_NOTICE_EN =
  'Based on the declared symptoms or safety criteria, proceeding through non-emergency remote consultation is unsafe. Please contact local emergency services (115 in Iran) or visit the nearest emergency department immediately.';
