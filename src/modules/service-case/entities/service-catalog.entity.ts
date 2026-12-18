import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { ServiceDomain } from '../constants';

/** Versioned, admin-managed service type. Case rows keep a key/version snapshot. */
@Entity({ schema: 'service_case', name: 'service_types' })
@Index('UQ_service_types_domain_key_version', ['domain', 'key', 'version'], {
  unique: true,
})
@Index('UQ_service_types_one_active', ['domain', 'key'], {
  unique: true,
  where: '"active" = true',
})
@Check('CHK_service_types_version', '"version" > 0')
@Check(
  'CHK_service_types_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class ServiceTypeConfig {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  service_type_id: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  @Column({ type: 'varchar', length: 80 })
  key: string;
  @Column({ type: 'varchar', length: 200 })
  name_fa: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @Column({ type: 'int', default: 1, name: 'schema_version' })
  schema_version: number;
  @Column({ type: 'uuid', nullable: true, name: 'form_schema_id' })
  form_schema_id: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Topic hierarchy: topic -> subtopics. Never hardcoded in application code. */
@Entity({ schema: 'service_case', name: 'service_topics' })
@Index('UQ_service_topics_domain_key_version', ['domain', 'key', 'version'], {
  unique: true,
})
@Index('UQ_service_topics_one_active', ['domain', 'key'], {
  unique: true,
  where: '"active" = true',
})
@Index(['domain', 'active', 'sort_order'])
@Check('CHK_service_topics_version', '"version" > 0')
@Check(
  'CHK_service_topics_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class ServiceTopic {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  topic_id: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  @Column({ type: 'varchar', length: 80 })
  key: string;
  @Column({ type: 'varchar', length: 200 })
  name_fa: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'uuid', nullable: true, name: 'parent_topic_id' })
  parent_topic_id: string | null;
  @Column({ type: 'varchar', length: 80, nullable: true })
  group_key: string | null;
  @Column({ type: 'int', default: 0, name: 'sort_order' })
  sort_order: number;
  @Column({ type: 'uuid', nullable: true, name: 'form_schema_id' })
  form_schema_id: string | null;
  /** Product-policy flag; the backend NEVER infers emergencies from text. */
  @Column({ type: 'boolean', default: false, name: 'out_of_scope' })
  out_of_scope: boolean;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @Column({ type: 'int', default: 1, name: 'schema_version' })
  schema_version: number;
  @Column({ type: 'varchar', length: 200, nullable: true, name: 'name_en' })
  name_en: string | null;
  @Column({ type: 'text', nullable: true, name: 'description_fa' })
  description_fa: string | null;
  @Column({ type: 'text', nullable: true, name: 'description_en' })
  description_en: string | null;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'general',
    name: 'topic_scope',
  })
  topic_scope: string;
  @Column({
    type: 'jsonb',
    default: () => `'[]'::jsonb`,
    name: 'service_type_keys',
  })
  service_type_keys: string[];
  @Column({ type: 'uuid', nullable: true, name: 'specialty_entry_id' })
  specialty_entry_id: string | null;
  @Column({
    type: 'jsonb',
    default: () => `'[]'::jsonb`,
    name: 'required_provider_types',
  })
  required_provider_types: string[];
  @Column({ type: 'uuid', nullable: true, name: 'linked_questionnaire_id' })
  linked_questionnaire_id: string | null;
  @Column({
    type: 'jsonb',
    default: () => `'[]'::jsonb`,
    name: 'allowed_document_types',
  })
  allowed_document_types: string[];
  @Column({
    type: 'jsonb',
    default: () => `'{}'::jsonb`,
    name: 'safety_rule_config',
  })
  safety_rule_config: Record<string, unknown>;
  @Column({
    type: 'jsonb',
    default: () => `'{}'::jsonb`,
    name: 'eligibility_rules',
  })
  eligibility_rules: Record<string, unknown>;
  @Column({ type: 'boolean', default: true, name: 'requires_clinical_intake' })
  requires_clinical_intake: boolean;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'LEGACY_PHASE1',
    name: 'governance_status',
  })
  governance_status: string;
  @Column({ type: 'uuid', nullable: true, name: 'created_by' })
  created_by: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'submitted_by' })
  submitted_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'submitted_at' })
  submitted_at: Date | null;
  @Column({ type: 'uuid', nullable: true, name: 'clinical_reviewed_by' })
  clinical_reviewed_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'clinical_approved_at' })
  clinical_approved_at: Date | null;
  @Column({ type: 'uuid', nullable: true, name: 'published_by' })
  published_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'published_at' })
  published_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'deprecated_at' })
  deprecated_at: Date | null;
  @Column({ type: 'text', nullable: true, name: 'review_notes' })
  review_notes: string | null;
  @Column({ type: 'text', nullable: true, name: 'change_reason' })
  change_reason: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Intent is independent of Topic and ServiceType (three separate concepts). */
@Entity({ schema: 'service_case', name: 'service_intents' })
@Index('UQ_service_intents_domain_key_version', ['domain', 'key', 'version'], {
  unique: true,
})
@Index('UQ_service_intents_one_active', ['domain', 'key'], {
  unique: true,
  where: '"active" = true',
})
@Index(['domain', 'active', 'sort_order'])
@Check('CHK_service_intents_version', '"version" > 0')
@Check(
  'CHK_service_intents_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class ServiceIntent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  intent_id: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  @Column({ type: 'varchar', length: 80 })
  key: string;
  @Column({ type: 'varchar', length: 200 })
  name_fa: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'varchar', length: 80, nullable: true })
  group_key: string | null;
  @Column({ type: 'int', default: 0, name: 'sort_order' })
  sort_order: number;
  @Column({ type: 'uuid', nullable: true, name: 'form_schema_id' })
  form_schema_id: string | null;
  @Column({ type: 'boolean', default: false, name: 'requires_review' })
  requires_review: boolean;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @Column({ type: 'int', default: 1, name: 'schema_version' })
  schema_version: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Versioned dynamic form schema. Only genuinely dynamic data uses JSONB. */
@Entity({ schema: 'service_case', name: 'case_form_schemas' })
@Index(
  'UQ_case_form_schemas_domain_key_version',
  ['domain', 'key', 'version'],
  { unique: true },
)
@Check(
  'CHK_case_form_schemas_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class CaseFormSchema {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  form_schema_id: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  @Column({ type: 'varchar', length: 80 })
  key: string;
  @Column({ type: 'int' })
  version: number;
  /** {fields:[{key,label_fa,type,required,max_length,options?}]} */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  schema: Record<string, unknown>;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Admin-managed tariff. Cases carry an immutable price snapshot. */
@Entity({ schema: 'service_case', name: 'pricing_configs' })
@Index('UQ_pricing_configs_type_version', ['service_type_id', 'version'], {
  unique: true,
})
@Index('UQ_pricing_configs_one_active', ['service_type_id'], {
  unique: true,
  where: '"active" = true',
})
@Check('CHK_pricing_amount_positive', '"amount_minor" > 0')
@Check(
  'CHK_pricing_commission_bps',
  '"commission_bps" >= 0 AND "commission_bps" <= 10000',
)
@Check(
  'CHK_pricing_explicit_split',
  `("provider_share_minor" IS NULL AND "platform_share_minor" IS NULL) OR
   ("provider_share_minor" >= 0 AND "platform_share_minor" >= 0 AND
    "amount_minor" = "provider_share_minor" + "platform_share_minor")`,
)
@Check(
  'CHK_pricing_configs_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class PricingConfig {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  pricing_config_id: string;
  @Column({ type: 'uuid', name: 'service_type_id' })
  service_type_id: string;
  @Column({ type: 'int' })
  version: number;
  /** Integer minor units; the currency is explicit, never assumed. */
  @Column({ type: 'bigint', name: 'amount_minor' })
  amount_minor: number;
  @Column({ type: 'varchar', length: 8 })
  currency: string;
  @Column({ type: 'int', name: 'commission_bps' })
  commission_bps: number;
  /** C-04 option A: explicit, admin-editable split (mirrors bps for reporting). */
  @Column({ type: 'bigint', nullable: true, name: 'provider_share_minor' })
  provider_share_minor: number | null;
  @Column({ type: 'bigint', nullable: true, name: 'platform_share_minor' })
  platform_share_minor: number | null;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @Column({ type: 'int', default: 1, name: 'schema_version' })
  schema_version: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * Configurable SLA times. NO numeric default is invented in code: an absent
 * policy fails closed and the case cannot be submitted.
 */
@Entity({ schema: 'service_case', name: 'sla_policies' })
@Index(
  'UQ_sla_policies_type_priority_version',
  ['service_type_id', 'priority', 'version'],
  { unique: true },
)
@Index('UQ_sla_policies_one_active', ['service_type_id', 'priority'], {
  unique: true,
  where: '"active" = true',
})
@Check(
  'CHK_sla_minutes_positive',
  '"acceptance_due_minutes" > 0 AND "first_response_due_minutes" > 0 AND "final_answer_due_minutes" > 0 AND "patient_reply_due_minutes" > 0',
)
@Check(
  'CHK_sla_policies_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')`,
)
export class SlaPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  sla_policy_id: string;
  @Column({ type: 'uuid', name: 'service_type_id' })
  service_type_id: string;
  @Column({ type: 'varchar', length: 24, default: 'standard' })
  priority: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'int', name: 'acceptance_due_minutes' })
  acceptance_due_minutes: number;
  @Column({ type: 'int', name: 'first_response_due_minutes' })
  first_response_due_minutes: number;
  @Column({ type: 'int', name: 'final_answer_due_minutes' })
  final_answer_due_minutes: number;
  @Column({ type: 'int', name: 'patient_reply_due_minutes' })
  patient_reply_due_minutes: number;
  @Column({ type: 'int', name: 'warning_minutes' })
  warning_minutes: number;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * Domain-specific configuration (follow-up limits, file limits, consent TTL,
 * assignment offer TTL, safety notices and notification templates). Values are
 * PRODUCT DECISIONS supplied by the admin API, not developer guesses.
 */
@Entity({ schema: 'service_case', name: 'service_policies' })
@Index('UQ_service_policies_domain_key_version', ['domain', 'key', 'version'], {
  unique: true,
})
@Index('UQ_service_policies_one_active', ['domain', 'key'], {
  unique: true,
  where: '"active" = true',
})
@Check('CHK_service_policies_version', '"version" > 0')
@Check(
  'CHK_service_policies_approval_status',
  `"approval_status" IN ('awaiting_product_approval','engineering_validated','product_approved','rejected') OR ("key"='consent' AND "approval_status" IN ('awaiting_legal_approval','legal_approved'))`,
)
export class ServicePolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  @Column({ type: 'varchar', length: 80 })
  key: string;
  @Column({ type: 'int' })
  version: number;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  config: Record<string, unknown>;
  @Column({ type: 'boolean', default: false })
  active: boolean;
  @Column({ type: 'timestamptz', nullable: true, name: 'effective_from' })
  effective_from: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'validation_status',
  })
  validation_status: string;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_product_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @Column({ type: 'int', default: 1, name: 'schema_version' })
  schema_version: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}


/** Standard clinical actions & procedures that can be part of services. */
@Entity({ schema: 'service_case', name: 'interventions' })
@Index('UQ_interventions_code', ['code'], { unique: true })
@Index(['category', 'is_active'])
export class InterventionEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  intervention_id: string;

  @Column({ type: 'varchar', length: 50, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name_fa: string;

  @Column({ type: 'varchar', length: 200 })
  name_en: string;

  @Column({ type: 'varchar', length: 100 })
  category: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  clinical_guideline_ref: string | null;

  @Column({ type: 'varchar', length: 50, array: true, default: () => "'{}'::varchar(50)[]" })
  authorized_profession_codes: string[];

  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" })
  required_qualifications: string[];

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/** Many-to-many linking Services to Interventions. */
@Entity({ schema: 'service_case', name: 'service_interventions' })
@Index(['service_type_id', 'execution_order'])
@Index(['intervention_id'])
export class ServiceInterventionEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  link_id: string;

  @Column({ type: 'uuid' })
  service_type_id: string;

  @Column({ type: 'uuid' })
  intervention_id: string;

  @Column({ type: 'boolean', default: true })
  is_mandatory: boolean;

  @Column({ type: 'int', default: 1 })
  execution_order: number;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Orthogonal delivery modes (Channel x Setting x Execution Model). */
@Entity({ schema: 'service_case', name: 'service_delivery_modes' })
@Index(['service_type_id', 'is_active'])
@Index(['interaction_channel', 'care_setting'])
export class ServiceDeliveryModeEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  delivery_mode_id: string;

  @Column({ type: 'uuid' })
  service_type_id: string;

  @Column({ type: 'varchar', length: 50 })
  interaction_channel:
    | 'CHANNEL-TEXT'
    | 'CHANNEL-VOICE'
    | 'CHANNEL-VIDEO'
    | 'CHANNEL-IN_PERSON'
    | 'CHANNEL-DEVICE_SYNC';

  @Column({ type: 'varchar', length: 50 })
  care_setting:
    | 'SETTING-CLINIC'
    | 'SETTING-HOME'
    | 'SETTING-WORKPLACE'
    | 'SETTING-LAB_CENTER'
    | 'SETTING-VIRTUAL';

  @Column({ type: 'varchar', length: 50, default: 'EXEC-DIRECT' })
  execution_model:
    | 'EXEC-DIRECT'
    | 'EXEC-SUPERVISED'
    | 'EXEC-DELEGATED'
    | 'EXEC-COLLABORATIVE'
    | 'EXEC-ALGORITHMIC';

  @Column({ type: 'int', default: 0 })
  min_notice_minutes: number;

  @Column({ type: 'int', default: 30 })
  max_duration_minutes: number;

  @Column({ type: 'boolean', default: false })
  requires_address: boolean;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Linking Service Types to Master Health Taxonomy (H01-H30). */
@Entity({ schema: 'service_case', name: 'service_topic_linkages' })
@Index(['service_type_id'])
@Index(['topic_code', 'is_primary'])
export class ServiceTopicLinkageEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  linkage_id: string;

  @Column({ type: 'uuid' })
  service_type_id: string;

  @Column({ type: 'varchar', length: 50 })
  topic_code: string;

  @Column({ type: 'int', default: 100 })
  relevance_weight: number;

  @Column({ type: 'boolean', default: true })
  is_primary: boolean;

  @Column({ type: 'boolean', default: false })
  is_commercial_prohibited: boolean;

  @Column({ type: 'text', nullable: true })
  clinical_indication: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
