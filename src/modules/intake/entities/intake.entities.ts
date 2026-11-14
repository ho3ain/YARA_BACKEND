import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import type {
  AnswerStatus,
  ClinicalRuleType,
  GovernanceStatus,
  ProvenanceType,
  QuestionType,
  RetentionDataCategory,
  RetentionDeletionMode,
  RetentionHoldTargetType,
  SensitivityLevel,
  ServiceModality,
  UrgencyLevel,
} from '../intake.constants';

@Entity({ schema: 'intake', name: 'clinical_questions' })
@Index('UQ_clinical_questions_key_version', ['question_key', 'version'], {
  unique: true,
})
@Index('UQ_clinical_questions_published', ['question_key'], {
  unique: true,
  where: `"governance_status" = 'PUBLISHED'`,
})
@Check('CHK_clinical_questions_version', '"version" > 0')
export class ClinicalQuestion {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  question_id: string;

  @Column({ type: 'varchar', length: 120 })
  question_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  parent_version_id: string | null;

  @Column({ type: 'text' })
  label_fa: string;

  @Column({ type: 'text' })
  label_en: string;

  @Column({ type: 'text', nullable: true })
  help_text_fa: string | null;

  @Column({ type: 'text', nullable: true })
  help_text_en: string | null;

  @Column({ type: 'varchar', length: 40 })
  question_type: QuestionType;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  options: Array<Record<string, unknown>>;

  @Column({
    type: 'jsonb',
    default: () =>
      `'{"none_of_the_above":false,"unknown":false,"declined":false}'::jsonb`,
  })
  special_options: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  validation_rules: Record<string, unknown>;

  @Column({ type: 'varchar', length: 24, default: 'standard' })
  sensitivity_level: SensitivityLevel;

  @Column({ type: 'boolean', default: true })
  is_phi: boolean;

  @Column({ type: 'varchar', length: 64, default: 'general' })
  clinical_category: string;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  tags: string[];

  @Column({ type: 'varchar', length: 40, default: 'topic_intake' })
  usage_scope: string;

  @Column({ type: 'varchar', length: 64, default: 'standard_clinical' })
  retention_policy_key: string;

  @Column({ type: 'boolean', default: false })
  ai_allowed: boolean;

  @Column({ type: 'boolean', default: true })
  reusable: boolean;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  governance_status: GovernanceStatus;

  @Column({ type: 'text', default: '' })
  change_summary: string;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'uuid' })
  created_by: string;

  @Column({ type: 'uuid', nullable: true })
  submitted_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  submitted_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  clinical_reviewed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  clinical_approved_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  published_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  published_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deprecated_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'clinical_questionnaires' })
@Index(
  'UQ_clinical_questionnaires_key_version',
  ['questionnaire_key', 'version'],
  { unique: true },
)
@Index('UQ_clinical_questionnaires_published', ['questionnaire_key'], {
  unique: true,
  where: `"governance_status" = 'PUBLISHED'`,
})
@Check('CHK_clinical_questionnaires_version', '"version" > 0')
export class ClinicalQuestionnaire {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  questionnaire_id: string;

  @Column({ type: 'varchar', length: 120 })
  questionnaire_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  parent_version_id: string | null;

  @Column({ type: 'varchar', length: 240 })
  title_fa: string;

  @Column({ type: 'varchar', length: 240 })
  title_en: string;

  @Column({ type: 'text', nullable: true })
  description_fa: string | null;

  @Column({ type: 'text', nullable: true })
  description_en: string | null;

  @Column({ type: 'uuid', nullable: true })
  topic_id: string | null;

  @Column({ type: 'varchar', length: 50, default: 'medical_services' })
  service_domain: string;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  sections: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  clinical_safety_notices: Record<string, unknown>;

  @Column({ type: 'varchar', length: 64, default: 'standard_clinical' })
  retention_policy_key: string;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  governance_status: GovernanceStatus;

  @Column({ type: 'text', default: '' })
  change_summary: string;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'uuid' })
  created_by: string;

  @Column({ type: 'uuid', nullable: true })
  submitted_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  submitted_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  clinical_reviewed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  clinical_approved_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  published_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  published_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deprecated_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'questionnaire_items' })
@Index('UQ_questionnaire_items_qn_q', ['questionnaire_id', 'question_id'], {
  unique: true,
})
export class QuestionnaireItem {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  item_id: string;

  @Column({ type: 'uuid' })
  questionnaire_id: string;

  @Column({ type: 'uuid' })
  question_id: string;

  @Column({ type: 'int' })
  question_version: number;

  @Column({ type: 'varchar', length: 80, default: 'main' })
  section_key: string;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @Column({ type: 'boolean', default: false })
  required: boolean;

  @Column({ type: 'jsonb', nullable: true })
  visibility_rule: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  override_validation: Record<string, unknown> | null;
}

@Entity({ schema: 'intake', name: 'clinical_rules' })
@Index('UQ_clinical_rules_key_version', ['rule_key', 'version'], {
  unique: true,
})
@Index('UQ_clinical_rules_published', ['rule_key'], {
  unique: true,
  where: `"governance_status" = 'PUBLISHED'`,
})
@Check('CHK_clinical_rules_version', '"version" > 0')
export class ClinicalRule {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  rule_id: string;

  @Column({ type: 'varchar', length: 120 })
  rule_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  questionnaire_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  topic_id: string | null;

  @Column({ type: 'varchar', length: 240 })
  name_fa: string;

  @Column({ type: 'varchar', length: 240 })
  name_en: string;

  @Column({ type: 'varchar', length: 40 })
  rule_type: ClinicalRuleType;

  @Column({ type: 'int', default: 100 })
  priority: number;

  @Column({ type: 'jsonb' })
  condition_ast: Record<string, unknown>;

  @Column({ type: 'jsonb' })
  effect_payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  governance_status: GovernanceStatus;

  @Column({ type: 'text', default: '' })
  change_summary: string;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'uuid' })
  created_by: string;

  @Column({ type: 'uuid', nullable: true })
  submitted_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  submitted_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  clinical_reviewed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  clinical_approved_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  published_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  published_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deprecated_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'governance_events' })
@Index('ix_intake_governance_events_entity', [
  'entity_type',
  'entity_id',
  'created_at',
])
export class GovernanceEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;

  @Column({ type: 'varchar', length: 40 })
  entity_type: 'QUESTION' | 'QUESTIONNAIRE' | 'RULE' | 'TOPIC';

  @Column({ type: 'uuid' })
  entity_id: string;

  @Column({ type: 'varchar', length: 120 })
  entity_key: string;

  @Column({ type: 'int' })
  entity_version: number;

  @Column({ type: 'varchar', length: 30, nullable: true })
  from_status: string | null;

  @Column({ type: 'varchar', length: 30 })
  to_status: string;

  @Column({ type: 'uuid' })
  actor_user_id: string;

  @Column({ type: 'varchar', length: 40 })
  actor_role: string;

  @Column({ type: 'text', default: '' })
  reason: string;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'intake', name: 'matching_feature_profiles' })
@Index('ix_matching_feature_profiles_owner', ['owner_user_id', 'created_at'])
export class MatchingFeatureProfile {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  profile_id: string;

  @Column({ type: 'varchar', length: 64 })
  pseudonym_id: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'varchar', length: 20 })
  requester_type: 'self' | 'representative';

  @Column({ type: 'uuid', nullable: true })
  representative_relationship_id: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  age_band: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  biological_sex_category: string | null;

  @Column({ type: 'varchar', length: 8 })
  physical_country_code: string;

  @Column({ type: 'varchar', length: 12, default: 'fa' })
  preferred_language: string;

  @Column({ type: 'varchar', length: 32 })
  service_modality: ServiceModality;

  @Column({ type: 'varchar', length: 24, default: 'routine' })
  urgency_level: UrgencyLevel;

  @Column({ type: 'varchar', length: 24, default: 'clear' })
  safety_screen_result: 'clear' | 'red_flag_warning' | 'emergency_blocked';

  @Column({ type: 'uuid', nullable: true })
  topic_id: string | null;

  @Column({ type: 'boolean', default: false })
  topic_unsure: boolean;

  @Column({ type: 'uuid', nullable: true })
  target_provider_user_id: string | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  provenance_summary: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  compatibility_result: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @Column({ type: 'text', nullable: true })
  archive_reason: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  redacted_at: Date | null;

  @Column({ type: 'varchar', length: 64, default: 'matching_ephemeral' })
  retention_policy_key: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'intake_sessions' })
@Index('ix_intake_sessions_owner_status', [
  'owner_user_id',
  'status',
  'updated_at',
])
export class IntakeSession {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  session_id: string;

  @Column({ type: 'uuid', nullable: true })
  case_id: string | null;

  @Column({ type: 'uuid' })
  matching_profile_id: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  topic_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  pinned_questionnaire_id: string | null;

  @Column({ type: 'int', nullable: true })
  pinned_questionnaire_version: number | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  pinned_schema_snapshot: Record<string, unknown>;

  @Column({ type: 'varchar', length: 30, default: 'IN_PROGRESS' })
  status:
    'IN_PROGRESS' | 'SUBMITTED' | 'LOCKED' | 'EMERGENCY_STOPPED' | 'EXPIRED';

  @Column({ type: 'varchar', length: 80, nullable: true })
  last_step_key: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  idempotency_key: string | null;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  safety_evaluation: Record<string, unknown>;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'DISABLED_DETERMINISTIC_ONLY',
  })
  ai_execution_mode: 'DISABLED_DETERMINISTIC_ONLY';

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @Column({ type: 'text', nullable: true })
  archive_reason: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  redacted_at: Date | null;

  @Column({ type: 'varchar', length: 64, default: 'standard_clinical' })
  retention_policy_key: string;

  @CreateDateColumn({ type: 'timestamptz' })
  started_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  submitted_at: Date | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'intake_answers' })
@Index('UQ_intake_answers_session_question', ['session_id', 'question_id'], {
  unique: true,
})
export class IntakeAnswer {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  answer_id: string;

  @Column({ type: 'uuid' })
  session_id: string;

  @Column({ type: 'uuid' })
  question_id: string;

  @Column({ type: 'varchar', length: 120 })
  question_key: string;

  @Column({ type: 'int' })
  question_version: number;

  @Column({ type: 'varchar', length: 30 })
  answer_status: AnswerStatus;

  @Column({ type: 'text', nullable: true })
  value_encrypted: string | null;

  @Column({ type: 'varchar', length: 32, default: 'patient_reported' })
  provenance_type: ProvenanceType;

  @Column({ type: 'int', default: 1 })
  current_revision_no: number;

  @Column({ type: 'uuid' })
  updated_by: string;

  @Column({ type: 'timestamptz', nullable: true })
  invalidated_at: Date | null;

  @Column({ type: 'text', nullable: true })
  invalidation_reason: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  invalidated_by_question_key: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  redacted_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'intake_answer_revisions' })
@Index('UQ_intake_answer_revisions_no', ['answer_id', 'revision_no'], {
  unique: true,
})
export class IntakeAnswerRevision {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  revision_id: string;

  @Column({ type: 'uuid' })
  answer_id: string;

  @Column({ type: 'uuid' })
  session_id: string;

  @Column({ type: 'uuid' })
  question_id: string;

  @Column({ type: 'int' })
  question_version: number;

  @Column({ type: 'int' })
  revision_no: number;

  @Column({ type: 'varchar', length: 30 })
  answer_status: AnswerStatus;

  @Column({ type: 'text', nullable: true })
  value_encrypted: string | null;

  @Column({ type: 'varchar', length: 32 })
  provenance_type: ProvenanceType;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'uuid' })
  changed_by: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'intake', name: 'retention_policies' })
export class RetentionPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'varchar', length: 64, unique: true })
  policy_key: string;

  @Column({ type: 'varchar', length: 64 })
  data_category: RetentionDataCategory;

  @Column({ type: 'varchar', length: 200 })
  title_fa: string;

  @Column({ type: 'varchar', length: 200 })
  title_en: string;

  @Column({ type: 'int' })
  retention_days: number;

  @Column({ type: 'int', nullable: true })
  archive_after_days: number | null;

  @Column({ type: 'varchar', length: 32 })
  deletion_mode: RetentionDeletionMode;

  @Column({ type: 'boolean', default: false })
  auto_execute_enabled: boolean;

  @Column({ type: 'boolean', default: true })
  requires_legal_signoff: boolean;

  @Column({ type: 'text', nullable: true })
  legal_basis_reference: string | null;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  approved_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'intake', name: 'retention_legal_holds' })
@Index('ix_retention_legal_holds_active', [
  'status',
  'data_category',
  'target_entity_type',
  'target_entity_id',
])
export class RetentionLegalHold {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  hold_id: string;

  @Column({ type: 'varchar', length: 64 })
  data_category: RetentionDataCategory;

  @Column({ type: 'varchar', length: 48 })
  target_entity_type: RetentionHoldTargetType;

  @Column({ type: 'uuid', nullable: true })
  target_entity_id: string | null;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'text', nullable: true })
  legal_reference: string | null;

  @Column({ type: 'varchar', length: 24, default: 'ACTIVE' })
  status: 'ACTIVE' | 'RELEASED';

  @Column({ type: 'uuid' })
  placed_by: string;

  @CreateDateColumn({ type: 'timestamptz' })
  placed_at: Date;

  @Column({ type: 'uuid', nullable: true })
  released_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  released_at: Date | null;

  @Column({ type: 'text', nullable: true })
  release_reason: string | null;
}

@Entity({ schema: 'intake', name: 'supported_countries' })
export class SupportedCountry {
  @PrimaryColumn({ type: 'varchar', length: 8 })
  country_code: string;

  @Column({ type: 'varchar', length: 120 })
  name_fa: string;

  @Column({ type: 'varchar', length: 120 })
  name_en: string;

  @Column({ type: 'varchar', length: 16, nullable: true })
  dial_code: string | null;

  @Column({ type: 'boolean', default: true })
  service_allowed: boolean;

  @Column({ type: 'boolean', default: false })
  phase3_jurisdiction_active: boolean;

  @Column({ type: 'boolean', default: false })
  requires_additional_notice: boolean;

  @Column({ type: 'text', nullable: true })
  notice_fa: string | null;

  @Column({ type: 'text', nullable: true })
  notice_en: string | null;

  @Column({ type: 'int', default: 100 })
  sort_order: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ type: 'uuid', nullable: true })
  updated_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

export const INTAKE_ENTITIES = [
  ClinicalQuestion,
  ClinicalQuestionnaire,
  QuestionnaireItem,
  ClinicalRule,
  GovernanceEvent,
  MatchingFeatureProfile,
  IntakeSession,
  IntakeAnswer,
  IntakeAnswerRevision,
  RetentionPolicy,
  RetentionLegalHold,
  SupportedCountry,
];
