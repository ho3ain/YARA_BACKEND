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
