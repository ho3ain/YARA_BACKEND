import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import {
  CASE_STATUSES,
  type CaseStatus,
  type ServiceDomain,
} from '../constants';

export const STATUS_CHECK_SQL = `("status" IN (${CASE_STATUSES.map((s) => `'${s}'`).join(', ')}))`;

/**
 * Shared Service Case. NO provider-specific foreign key: medical/support domains reuse the
 * same core. Provider identity is `assigned_provider_user_id` and is nullable.
 * Health text is stored ENCRYPTED (EncryptionService/AES-GCM), never in logs,
 * audit payloads, notifications or outbox events.
 */
@Entity({ schema: 'service_case', name: 'service_cases' })
@Index('UQ_service_cases_number', ['case_number'], { unique: true })
@Index(
  'UQ_service_cases_create_dedupe',
  ['owner_user_id', 'create_dedupe_key'],
  {
    unique: true,
    where: '"create_dedupe_key" IS NOT NULL',
  },
)
@Index('IX_service_cases_owner_created', ['owner_user_id', 'created_at'])
@Index('IX_service_cases_assignment_queue', [
  'domain',
  'status',
  'priority',
  'created_at',
])
@Index('IX_service_cases_provider_status', [
  'assigned_provider_user_id',
  'status',
])
@Check('CHK_service_cases_status', STATUS_CHECK_SQL)
@Check('CHK_service_cases_version', '"version" >= 0')
export class ServiceCase {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  case_id: string;
  @Column({ type: 'varchar', length: 40, name: 'case_number' })
  case_number: string;
  @Column({ type: 'varchar', length: 50 })
  domain: ServiceDomain;
  /** Snapshot of the selected service type (never a FK-only mutable link). */
  @Column({ type: 'uuid', name: 'service_type_id' })
  service_type_id: string;
  @Column({ type: 'varchar', length: 80, name: 'service_type_key' })
  service_type_key: string;
  @Column({ type: 'int', name: 'service_type_version' })
  service_type_version: number;
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;
  @Column({ type: 'uuid', nullable: true, name: 'patient_user_id' })
  patient_user_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'actual_patient_id' })
  actual_patient_id: string | null;
  @Column({
    type: 'varchar',
    length: 20,
    default: 'self',
    name: 'requester_type',
  })
  requester_type: 'self' | 'representative';
  @Column({
    type: 'uuid',
    nullable: true,
    name: 'representative_relationship_id',
  })
  representative_relationship_id: string | null;
  @Column({
    type: 'varchar',
    length: 8,
    nullable: true,
    name: 'physical_country_code',
  })
  physical_country_code: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'target_provider_user_id' })
  target_provider_user_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'intake_session_id' })
  intake_session_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'matching_profile_id' })
  matching_profile_id: string | null;
  @Column({ type: 'jsonb', nullable: true, name: 'safety_disposition' })
  safety_disposition: Record<string, unknown> | null;
  @Column({ type: 'uuid', nullable: true, name: 'topic_id' })
  topic_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'intent_id' })
  intent_id: string | null;
  @Column({ type: 'jsonb', nullable: true, name: 'catalog_snapshot' })
  catalog_snapshot: Record<string, unknown> | null;
  @Column({ type: 'text', nullable: true, name: 'question_encrypted' })
  question_encrypted: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'form_schema_id' })
  form_schema_id: string | null;
  @Column({ type: 'int', nullable: true, name: 'form_schema_version' })
  form_schema_version: number | null;
  @Column({ type: 'varchar', length: 24, default: 'standard' })
  priority: string;
  @Column({ type: 'varchar', length: 30, default: 'draft' })
  status: CaseStatus;
  @Column({ type: 'uuid', nullable: true, name: 'assigned_provider_user_id' })
  assigned_provider_user_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'conversation_id' })
  conversation_id: string | null;
  /** Immutable commercial snapshot taken at draft creation. */
  @Column({ type: 'jsonb', nullable: true, name: 'price_snapshot' })
  price_snapshot: Record<string, unknown> | null;
  @Column({ type: 'jsonb', nullable: true, name: 'policy_snapshot' })
  policy_snapshot: Record<string, unknown> | null;
  @Column({ type: 'int', default: 1, name: 'policy_snapshot_version' })
  policy_snapshot_version: number;
  @Column({ type: 'uuid', nullable: true, name: 'payment_id' })
  payment_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'sla_policy_id' })
  sla_policy_id: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'acceptance_due_at' })
  acceptance_due_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'first_response_due_at',
  })
  first_response_due_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'final_answer_due_at' })
  final_answer_due_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'patient_reply_due_at' })
  patient_reply_due_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'sla_warning_at' })
  sla_warning_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'sla_breached_at' })
  sla_breached_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'first_response_at' })
  first_response_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'submitted_at' })
  submitted_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'accepted_at' })
  accepted_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'resolved_at' })
  resolved_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'completed_at' })
  completed_at: Date | null;
  @Column({ type: 'uuid', nullable: true, name: 'cancelled_by' })
  cancelled_by: string | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'cancellation_reason',
  })
  cancellation_reason: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'referral_id' })
  referral_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'final_answer_message_id' })
  final_answer_message_id: string | null;
  @Column({ type: 'int', default: 0, name: 'follow_up_count' })
  follow_up_count: number;
  @Column({ type: 'int', default: 0 })
  version: number;
  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'create_dedupe_key',
  })
  create_dedupe_key: string | null;
  // Consolidated consultation lifecycle columns (migration 1799900002004).
  @Column({ type: 'timestamptz', nullable: true, name: 'chat_started_at' })
  chat_started_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'chat_expires_at' })
  chat_expires_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'closed_at' })
  closed_at: Date | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'close_reason_code',
  })
  close_reason_code: string | null;
  @Column({ type: 'text', nullable: true, name: 'close_reason_note' })
  close_reason_note: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'end_requested_at' })
  end_requested_at: Date | null;
  @Column({ type: 'uuid', nullable: true, name: 'end_requested_by' })
  end_requested_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'end_confirmed_at' })
  end_confirmed_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'appeal_deadline_at' })
  appeal_deadline_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'access_expires_at' })
  access_expires_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'response_cycle_started_at',
  })
  response_cycle_started_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'response_cycle_due_at',
  })
  response_cycle_due_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'last_patient_message_at',
  })
  last_patient_message_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'last_provider_response_at',
  })
  last_provider_response_at: Date | null;
  @Column({
    type: 'timestamptz',
    nullable: true,
    name: 'acceptance_expired_at',
  })
  acceptance_expired_at: Date | null;
  @Column({ type: 'boolean', default: false, name: 'auto_closed' })
  auto_closed: boolean;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'service_case', name: 'case_answers' })
@Index('UQ_case_answers_case_key', ['case_id', 'field_key'], { unique: true })
export class CaseAnswer {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  answer_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'varchar', length: 80, name: 'field_key' })
  field_key: string;
  @Column({ type: 'text', name: 'value_encrypted' })
  value_encrypted: string;
  @Column({ type: 'int', name: 'schema_version' })
  schema_version: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Append-only transition history; rows are never edited. */
@Entity({ schema: 'service_case', name: 'workflow_transitions' })
@Index('IX_workflow_transitions_case_at', ['case_id', 'created_at'])
export class WorkflowTransition {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  transition_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'varchar', length: 30, name: 'from_status' })
  from_status: string;
  @Column({ type: 'varchar', length: 30, name: 'to_status' })
  to_status: string;
  // BOOT-SWEEP-001: NULL for actorKind='system' (no human actor exists).
  // The FK to auth.users is preserved: a non-NULL value is always a real user.
  @Column({ type: 'uuid', name: 'actor_user_id', nullable: true })
  actor_user_id: string | null;
  @Column({ type: 'varchar', length: 20, name: 'actor_kind' })
  actor_kind: string;
  @Column({ type: 'varchar', length: 200, nullable: true })
  reason: string | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'correlation_id',
  })
  correlation_id: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** User-facing timeline. Metadata contains IDs/state codes only, NEVER PHI. */
@Entity({ schema: 'service_case', name: 'case_timeline' })
@Index('IX_case_timeline_case_at', ['case_id', 'created_at'])
export class CaseTimelineEntry {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  timeline_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'varchar', length: 80, name: 'event_type' })
  event_type: string;
  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actor_user_id: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true, name: 'from_status' })
  from_status: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true, name: 'to_status' })
  to_status: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Encrypted private file. NO public URL; access requires case policy + token. */
@Entity({ schema: 'service_case', name: 'attachments' })
@Index('IX_attachments_case', ['case_id'])
@Index('UQ_attachments_storage_key', ['storage_key'], { unique: true })
@Index('UQ_attachments_dedupe', ['case_id', 'dedupe_key'], {
  unique: true,
  where: '"dedupe_key" IS NOT NULL',
})
@Check('CHK_attachments_size', '"size_bytes" > 0')
@Check(
  'CHK_attachments_scan_state',
  `"scan_state" IN ('uploaded','quarantined','scanning','clean','rejected','scan_failed')`,
)
@Check('CHK_attachments_crypto_version', '"crypto_version" IN (1,2)')
export class CaseAttachment {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attachment_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', nullable: true, name: 'message_id' })
  message_id: string | null;
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;
  @Column({ type: 'varchar', length: 255, name: 'storage_key' })
  storage_key: string;
  @Column({ type: 'varchar', length: 100, name: 'detected_mime_type' })
  detected_mime_type: string;
  @Column({ type: 'varchar', length: 100, name: 'declared_mime_type' })
  declared_mime_type: string;
  @Column({ type: 'int', name: 'size_bytes' })
  size_bytes: number;
  @Column({ type: 'varchar', length: 64, name: 'sha256' })
  sha256: string;
  @Column({ type: 'varchar', length: 128, nullable: true, name: 'dedupe_key' })
  dedupe_key: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'intake_session_id' })
  intake_session_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'question_id' })
  question_id: string | null;
  @Column({
    type: 'varchar',
    length: 80,
    nullable: true,
    name: 'document_type',
  })
  document_type: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'archived_at' })
  archived_at: Date | null;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'not_available',
    name: 'scan_status',
  })
  scan_status: string;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'quarantined',
    name: 'scan_state',
  })
  scan_state: string;
  @Column({ type: 'int', default: 0, name: 'scan_attempts' })
  scan_attempts: number;
  @Column({ type: 'int', default: 2, name: 'crypto_version' })
  crypto_version: number;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'scan_last_error_code',
  })
  scan_last_error_code: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'scan_started_at' })
  scan_started_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'scanned_at' })
  scanned_at: Date | null;
  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'scanner_name',
  })
  scanner_name: string | null;
  @Column({
    type: 'timestamptz',
    default: () => 'now()',
    name: 'quarantined_at',
  })
  quarantined_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'released_at' })
  released_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'rejected_at' })
  rejected_at: Date | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'scan_policy_version',
  })
  scan_policy_version: string | null;
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'scan_result_digest',
  })
  scan_result_digest: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deleted_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * Case-scoped, revocable consent for FUTURE health-record access. Sprint 1
 * exposes NO health-record read API: submitting a case is not blanket consent.
 */
@Entity({ schema: 'service_case', name: 'case_consents' })
@Index('IX_case_consents_case_status', ['case_id', 'status'])
@Check('CHK_case_consents_expiry', '"expires_at" > "granted_at"')
@Check(
  'CHK_case_consents_approval_status',
  `"approval_status" IN ('awaiting_legal_approval','engineering_validated','legal_approved','rejected')`,
)
export class CaseConsent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  consent_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'patient_user_id' })
  patient_user_id: string;
  @Column({ type: 'varchar', length: 80 })
  purpose: string;
  @Column({ type: 'text', array: true })
  scopes: string[];
  @Column({ type: 'varchar', length: 40, name: 'policy_version' })
  policy_version: string;
  @Column({ type: 'varchar', length: 20, default: 'granted' })
  status: string;
  @Column({ type: 'timestamptz', name: 'granted_at' })
  granted_at: Date;
  @Column({ type: 'timestamptz', name: 'expires_at' })
  expires_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'revoked_at' })
  revoked_at: Date | null;
  @Column({ type: 'uuid', nullable: true, name: 'revoked_by' })
  revoked_by: string | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'consent_text_version',
  })
  consent_text_version: string | null;
  @Column({
    type: 'varchar',
    length: 40,
    nullable: true,
    name: 'approved_purpose_version',
  })
  approved_purpose_version: string | null;
  @Column({ type: 'jsonb', nullable: true, name: 'policy_snapshot' })
  policy_snapshot: Record<string, unknown> | null;
  @Column({ type: 'varchar', length: 40, default: 'patient_api' })
  source: string;
  @Column({ type: 'uuid', nullable: true, name: 'supersedes_consent_id' })
  supersedes_consent_id: string | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'revocation_reason',
  })
  revocation_reason: string | null;
  @Column({
    type: 'varchar',
    length: 40,
    default: 'awaiting_legal_approval',
    name: 'approval_status',
  })
  approval_status: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'service_case', name: 'case_referrals' })
@Index('IX_case_referrals_case', ['case_id'])
export class CaseReferral {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  referral_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'actor_user_id' })
  actor_user_id: string;
  @Column({ type: 'varchar', length: 50, name: 'target_domain' })
  target_domain: string;
  @Column({ type: 'varchar', length: 200 })
  reason: string;
  /** Only minimum permitted identifiers; never a copy of health records. */
  @Column({
    type: 'jsonb',
    default: () => "'{}'::jsonb",
    name: 'permitted_data',
  })
  permitted_data: Record<string, unknown>;
  @Column({ type: 'varchar', length: 40, name: 'policy_version' })
  policy_version: string;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'service_case', name: 'case_feedback' })
@Index('UQ_case_feedback_owner', ['case_id', 'owner_user_id'], { unique: true })
@Check('CHK_case_feedback_rating', '"rating" >= 1 AND "rating" <= 5')
export class CaseFeedback {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  feedback_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'owner_user_id' })
  owner_user_id: string;
  @Column({ type: 'int' })
  rating: number;
  @Column({ type: 'text', nullable: true, name: 'comment_encrypted' })
  comment_encrypted: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
