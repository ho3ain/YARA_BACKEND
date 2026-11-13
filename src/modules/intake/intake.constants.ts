export const GOVERNANCE_STATUSES = [
  'LEGACY_PHASE1',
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
export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

export const QUESTION_TYPES = [
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'BOOLEAN',
  'NUMBER',
  'SCALE',
  'DATE',
  'DATETIME',
  'DURATION',
  'SHORT_TEXT',
  'LONG_TEXT',
  'STRUCTURED_GROUP',
  'FILE_DOCUMENT_REFERENCE',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const CLIENT_EDITABLE_ANSWER_STATUSES = [
  'ANSWERED',
  'NONE_OF_THE_ABOVE',
  'UNKNOWN',
  'NOT_ANSWERED',
  'DECLINED',
] as const;
export type ClientEditableAnswerStatus =
  (typeof CLIENT_EDITABLE_ANSWER_STATUSES)[number];

export const ANSWER_STATUSES = [
  ...CLIENT_EDITABLE_ANSWER_STATUSES,
  'INVALIDATED',
] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

export const SENSITIVITY_LEVELS = [
  'standard',
  'sensitive',
  'restricted',
] as const;
export type SensitivityLevel = (typeof SENSITIVITY_LEVELS)[number];

export const RULE_TYPES = [
  'VISIBILITY',
  'REQUIRED_OVERRIDE',
  'SAFETY_FLAG',
  'EMERGENCY_REDIRECT',
  'PROVIDER_ELIGIBILITY',
  'DOCUMENT_REQUIREMENT',
  'COMPATIBILITY_CHECK',
  'TRIAGE_ADVICE',
] as const;
export type ClinicalRuleType = (typeof RULE_TYPES)[number];

export const AST_OPERATORS = [
  'AND',
  'OR',
  'NOT',
  'EQ',
  'NEQ',
  'IN',
  'NOT_IN',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'CONTAINS',
  'IS_ANSWERED',
  'IS_STATUS',
] as const;
export type AstOperator = (typeof AST_OPERATORS)[number];

export const SERVICE_MODALITIES = [
  'text_consultation',
  'phone_consultation',
  'video_consultation',
  'in_person',
  'unsure',
] as const;
export type ServiceModality = (typeof SERVICE_MODALITIES)[number];

export const URGENCY_LEVELS = [
  'emergency_flagged',
  'urgent',
  'routine',
] as const;
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const PROVENANCE_TYPES = [
  'patient_reported',
  'representative_reported',
  'system_derived',
] as const;
export type ProvenanceType = (typeof PROVENANCE_TYPES)[number];

export const DATA_SHARING_TYPES = [
  'MEDICATIONS',
  'MEDICATION_ADHERENCE',
  'PRESCRIPTIONS',
  'LAB_RESULTS',
  'HEALTH_OBSERVATIONS',
  'CLINICAL_HISTORY',
  'ATTACHMENTS',
] as const;
export type DataSharingType = (typeof DATA_SHARING_TYPES)[number];

export const DATA_SHARING_PURPOSES = [
  'CONSULTATION_ASSESSMENT',
  'MEDICATION_SAFETY_REVIEW',
  'ADHERENCE_FOLLOWUP',
  'CLINICAL_CONTEXT',
] as const;
export type DataSharingPurpose = (typeof DATA_SHARING_PURPOSES)[number];

export const RETENTION_DATA_CATEGORIES = [
  'IDENTITY_DATA',
  'MATCHING_INTAKE',
  'CLINICAL_ANSWERS',
  'CLINICAL_DOCUMENTS',
  'CONSENT_RECORDS',
  'DATA_ACCESS_REQUESTS',
  'DATA_SHARING_GRANTS',
  'AUDIT_LOGS',
  'MEDICATION_ADHERENCE_REFERENCES',
] as const;
export type RetentionDataCategory = (typeof RETENTION_DATA_CATEGORIES)[number];

export const RETENTION_DELETION_MODES = [
  'ARCHIVE_ONLY',
  'SOFT_REDACT',
  'ANONYMIZE',
  'DELETE_ALLOWED',
] as const;
export type RetentionDeletionMode = (typeof RETENTION_DELETION_MODES)[number];

export const IMMUTABLE_RETENTION_CATEGORIES: readonly RetentionDataCategory[] =
  ['AUDIT_LOGS', 'CONSENT_RECORDS', 'DATA_SHARING_GRANTS'];

export const RETENTION_HOLD_TARGET_TYPES = [
  'INTAKE_SESSION',
  'SERVICE_CASE',
  'MATCHING_PROFILE',
  'PATIENT',
  'GLOBAL_CATEGORY',
] as const;
export type RetentionHoldTargetType =
  (typeof RETENTION_HOLD_TARGET_TYPES)[number];
