import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ schema: 'safety', name: 'safety_protocols' })
@Index('UQ_safety_protocols_key_ver', ['protocol_key', 'version'], {
  unique: true,
})
export class SafetyProtocol {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  protocol_id: string;

  @Column({ type: 'varchar', length: 120 })
  protocol_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  parent_version_id: string | null;

  @Column({ type: 'varchar', length: 64 })
  scenario_category: string;

  @Column({ type: 'text' })
  title_fa: string;

  @Column({ type: 'text' })
  title_en: string;

  @Column({ type: 'text', nullable: true })
  description_fa: string | null;

  @Column({ type: 'text', nullable: true })
  description_en: string | null;

  @Column({ type: 'varchar', length: 24, default: 'both' })
  provider_type_scope: string;

  @Column({ type: 'jsonb', default: () => '\'["IR"]\'::jsonb' })
  country_scope: string[];

  @Column({
    type: 'jsonb',
    default: () =>
      '\'["text_consultation","phone_consultation","video_consultation","in_person","unsure"]\'::jsonb',
  })
  modality_scope: string[];

  @Column({ type: 'varchar', length: 32, default: 'URGENT_CLINICAL_REVIEW' })
  default_routing_path: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  escalation_policy: Record<string, unknown>;

  @Column({ type: 'text', nullable: true })
  emergency_notice_fa: string | null;

  @Column({ type: 'text', nullable: true })
  emergency_notice_en: string | null;

  @Column({ type: 'varchar', length: 32, default: 'CONSERVATIVE_HOLD' })
  missing_answer_policy: string;

  @Column({ type: 'boolean', default: false })
  is_template_only: boolean;

  @Column({ type: 'boolean', default: true })
  requires_clinical_approval: boolean;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  governance_blueprint: Record<string, unknown>;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  governance_status: string;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  effective_to: Date | null;

  @Column({ type: 'text', default: '' })
  change_summary: string;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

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

  // ── Phase 3 Final Gap Closure (§6.2 explicit fields) ────────────────
  @Column({ type: 'text', nullable: true })
  clinical_source: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  clinical_approver_name: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  age_group_scope: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  service_type_scope: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  related_question_keys: string[];

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  trigger_definitions: Record<string, unknown>;

  @Column({ type: 'text', nullable: true })
  required_action: string | null;

  @Column({ type: 'text', nullable: true })
  user_guidance_fa: string | null;

  @Column({ type: 'text', nullable: true })
  user_guidance_en: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  human_intervention_policy: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  handoff_fields: string[];

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  followup_requirements: Record<string, unknown>;

  @Column({ type: 'varchar', length: 32, nullable: true })
  legal_approval_status: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  last_reviewed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  review_due_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_rules' })
@Index('UQ_safety_rules_key_ver', ['rule_key', 'version'], { unique: true })
export class SafetyRule {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  rule_id: string;

  @Column({ type: 'varchar', length: 120 })
  rule_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  parent_version_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  protocol_id: string | null;

  @Column({ type: 'varchar', length: 64 })
  scenario_category: string;

  @Column({ type: 'varchar', length: 32 })
  safety_layer: string;

  @Column({ type: 'varchar', length: 40 })
  rule_category: string;

  @Column({ type: 'varchar', length: 24, default: 'both' })
  provider_type_scope: string;

  @Column({ type: 'jsonb', default: () => '\'["IR"]\'::jsonb' })
  country_scope: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  topic_ids: string[];

  @Column({ type: 'int', default: 100 })
  priority: number;

  @Column({ type: 'text' })
  title_fa: string;

  @Column({ type: 'text' })
  title_en: string;

  @Column({ type: 'text', nullable: true })
  rationale: string | null;

  @Column({ type: 'jsonb' })
  condition_ast: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  effect_payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 32, default: 'URGENT_CLINICAL_REVIEW' })
  routing_impact: string;

  @Column({ type: 'boolean', default: false })
  is_template_only: boolean;

  @Column({ type: 'boolean', default: true })
  requires_clinical_approval: boolean;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  governance_status: string;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  effective_to: Date | null;

  @Column({ type: 'text', default: '' })
  change_summary: string;

  @Column({ type: 'text', nullable: true })
  change_reason: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'uuid', nullable: true })
  created_by: string | null;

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

  // ── Phase 3 Final Gap Closure (§6.1 explicit fields) ────────────────
  @Column({ type: 'text', nullable: true })
  clinical_source: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  clinical_approver_name: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  age_group_scope: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  service_type_scope: string[];

  @Column({ type: 'text', nullable: true })
  required_action: string | null;

  @Column({ type: 'text', nullable: true })
  patient_guidance_fa: string | null;

  @Column({ type: 'text', nullable: true })
  patient_guidance_en: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  human_intervention_policy: Record<string, unknown>;

  @Column({ type: 'timestamptz', nullable: true })
  last_reviewed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  review_due_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_policies' })
@Index('UQ_safety_policies_key_ver', ['policy_key', 'version'], {
  unique: true,
})
@Check('approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by')
export class SafetyPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'varchar', length: 64 })
  policy_key: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'jsonb' })
  config: Record<string, unknown>;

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

@Entity({ schema: 'safety', name: 'safety_governance_events' })
export class SafetyGovernanceEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;

  @Column({ type: 'varchar', length: 32 })
  entity_type: string;

  @Column({ type: 'uuid' })
  entity_id: string;

  @Column({ type: 'varchar', length: 120 })
  entity_key: string;

  @Column({ type: 'int' })
  entity_version: number;

  @Column({ type: 'varchar', length: 32, nullable: true })
  from_status: string | null;

  @Column({ type: 'varchar', length: 32 })
  to_status: string;

  @Column({ type: 'uuid' })
  actor_user_id: string;

  @Column({ type: 'varchar', length: 40 })
  actor_role: string;

  @Column({ type: 'text', default: '' })
  reason: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_assessments' })
export class SafetyAssessment {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  assessment_id: string;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  intake_session_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'int', default: 1 })
  assessment_version: number;

  @Column({ type: 'varchar', length: 40 })
  trigger_source: string;

  @Column({ type: 'varchar', length: 8 })
  physical_country_code: string;

  @Column({ type: 'varchar', length: 24, nullable: true })
  provider_type_target: string | null;

  @Column({ type: 'varchar', length: 32 })
  routing_path: string;

  @Column({ type: 'varchar', length: 40 })
  safety_disposition: string;

  @Column({ type: 'boolean', default: false })
  matching_permitted: boolean;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'DISABLED_DETERMINISTIC_ONLY',
  })
  ai_execution_mode: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  pinned_policy_snapshot: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  pinned_rules_snapshot: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  triggered_flags: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  conservative_gaps: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  integration_contracts: Record<string, unknown>;

  @Column({ type: 'varchar', length: 24, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'varchar', length: 128 })
  input_fingerprint: string;

  // ── Phase 3 Final Gap Closure (§7.1 explicit fields) ────────────────
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  answer_references: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  reason_codes: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  required_actions: string[];

  @Column({ type: 'varchar', length: 128, nullable: true })
  correlation_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  reassessment_of_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_layer_results' })
export class SafetyLayerResult {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  layer_result_id: string;

  @Column({ type: 'uuid' })
  assessment_id: string;

  @Column({ type: 'varchar', length: 32 })
  layer_code: string;

  @Column({ type: 'int' })
  layer_order: number;

  @Column({ type: 'varchar', length: 32 })
  outcome: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  matched_rule_keys: string[];

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  details: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz', name: 'evaluated_at' })
  evaluated_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_escalations' })
export class SafetyEscalation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  escalation_id: string;

  @Column({ type: 'uuid' })
  assessment_id: string;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'varchar', length: 32 })
  escalation_type: string;

  @Column({ type: 'varchar', length: 20 })
  severity: string;

  @Column({ type: 'varchar', length: 32, default: 'OPEN' })
  status: string;

  @Column({ type: 'uuid', nullable: true })
  assigned_reviewer_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  claimed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  sla_due_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  resolved_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolved_at: Date | null;

  @Column({ type: 'varchar', length: 40, nullable: true })
  resolution_action: string | null;

  @Column({ type: 'text', nullable: true })
  resolution_notes: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;

  // ── Phase 3 Final Gap Closure (§7.2 explicit fields) ────────────────
  @Column({ type: 'varchar', length: 20, nullable: true })
  priority: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  reassignment_history: Array<Record<string, unknown>>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  escalation_history: Array<Record<string, unknown>>;

  @Column({ type: 'timestamptz', nullable: true })
  overdue_notified_at: Date | null;

  @Column({ type: 'int', default: 1 })
  row_version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_incidents' })
export class SafetyIncident {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  incident_id: string;

  @Column({ type: 'uuid', nullable: true })
  escalation_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  assessment_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'varchar', length: 40, unique: true })
  incident_code: string;

  @Column({
    type: 'varchar',
    length: 40,
    default: 'CLINICAL_SAFETY_SIGNAL',
  })
  incident_type: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  scenario_category: string | null;

  @Column({ type: 'varchar', length: 20 })
  severity: string;

  @Column({ type: 'varchar', length: 24, default: 'OPEN' })
  status: string;

  @Column({ type: 'text' })
  summary_non_phi: string;

  @Column({ type: 'uuid', nullable: true })
  reported_by: string | null;

  @Column({ type: 'uuid', nullable: true })
  owner_user_id: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  reported_role: string | null;

  @Column({ type: 'uuid', nullable: true })
  assigned_to: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  timeline: Array<Record<string, unknown>>;

  @Column({ type: 'uuid', nullable: true })
  closed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  closed_at: Date | null;

  @Column({ type: 'text', nullable: true })
  closure_notes: string | null;

  // ── Phase 3 Final Gap Closure (§7.3 explicit fields) ────────────────
  @Column({ type: 'timestamptz', nullable: true })
  detected_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  reported_at: Date | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  investigation_status: string | null;

  @Column({ type: 'text', nullable: true })
  corrective_action: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'safety', name: 'safety_followups' })
export class SafetyFollowup {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  followup_id: string;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  assessment_id: string | null;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  provider_user_id: string | null;

  @Column({
    type: 'varchar',
    length: 40,
    default: 'POST_CONSULTATION_GUIDANCE',
  })
  followup_type: string;

  @Column({ type: 'text' })
  warning_signs_fa: string;

  @Column({ type: 'text', nullable: true })
  warning_signs_en: string | null;

  @Column({ type: 'text' })
  action_plan_fa: string;

  @Column({ type: 'timestamptz', nullable: true })
  due_at: Date | null;

  @Column({ type: 'varchar', length: 32, default: 'SCHEDULED' })
  status: string;

  @Column({ type: 'boolean', default: false })
  patient_reported_deterioration: boolean;

  @Column({ type: 'text', nullable: true })
  patient_notes: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  acknowledged_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'uuid' })
  created_by: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

export const SAFETY_ENTITIES = [
  SafetyProtocol,
  SafetyRule,
  SafetyPolicy,
  SafetyGovernanceEvent,
  SafetyAssessment,
  SafetyLayerResult,
  SafetyEscalation,
  SafetyIncident,
  SafetyFollowup,
];
