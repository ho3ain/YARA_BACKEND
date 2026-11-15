import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Phase 5 — Consultation Lifecycle & Communication entities.
 *
 * ServiceCase IS the CareSession — no parallel session entity.
 * CaseConversation/CaseMessage/CaseAttachment are extended in service_case.
 * ClinicalRecord is versioned and scoped (Doctor/Pharmacist).
 * CallSession is foundation only — no real RTC, no recording.
 */

// ── ClinicalRecord ─────────────────────────────────────────────────────
@Entity({ schema: 'clinical', name: 'clinical_records' })
@Index('IX_clinical_records_case', ['service_case_id', 'version'])
export class ClinicalRecord {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  record_id: string;

  @Column({ type: 'uuid', name: 'service_case_id' })
  service_case_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'care_request_id' })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'care_assignment_id' })
  care_assignment_id: string | null;

  @Column({ type: 'uuid', name: 'author_user_id' })
  author_user_id: string;

  @Column({ type: 'varchar', length: 20, name: 'author_role' })
  author_role: string;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'varchar', length: 20, default: 'DRAFT' })
  status: string;

  @Column({ type: 'text', nullable: true, name: 'reason_for_visit' })
  reason_for_visit: string | null;

  @Column({ type: 'text', nullable: true, name: 'confirmed_history' })
  confirmed_history: string | null;

  @Column({ type: 'text', nullable: true, name: 'patient_shared_info' })
  patient_shared_info: string | null;

  @Column({ type: 'text', nullable: true, name: 'provider_findings' })
  provider_findings: string | null;

  @Column({ type: 'text', nullable: true, name: 'provider_assessment' })
  provider_assessment: string | null;

  @Column({ type: 'text', nullable: true })
  recommendations: string | null;

  @Column({ type: 'text', nullable: true, name: 'care_plan' })
  care_plan: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'prescription_reference_id' })
  prescription_reference_id: string | null;

  @Column({ type: 'boolean', default: false, name: 'need_follow_up' })
  need_follow_up: boolean;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'referral_specialty',
  })
  referral_specialty: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'finalized_at' })
  finalized_at: Date | null;

  @Column({ type: 'uuid', nullable: true, name: 'finalized_by' })
  finalized_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

// ── ClinicalFinding ────────────────────────────────────────────────────
@Entity({ schema: 'clinical', name: 'clinical_findings' })
@Index('IX_clinical_findings_record', ['record_id'])
export class ClinicalFinding {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  finding_id: string;

  @Column({ type: 'uuid', name: 'record_id' })
  record_id: string;

  @Column({ type: 'varchar', length: 40, name: 'finding_type' })
  finding_type: string;

  @Column({ type: 'text' })
  description: string;

  @Column({ type: 'varchar', length: 40, default: 'PROVIDER_OBSERVED' })
  source: string;

  @Column({ type: 'uuid', name: 'recorded_by' })
  recorded_by: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  recorded_at: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

// ── CarePlan ───────────────────────────────────────────────────────────
@Entity({ schema: 'clinical', name: 'care_plans' })
@Index('IX_care_plans_record', ['record_id'])
export class CarePlan {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  plan_id: string;

  @Column({ type: 'uuid', name: 'record_id' })
  record_id: string;

  @Column({ type: 'varchar', length: 40, name: 'item_type' })
  item_type: string;

  @Column({ type: 'text' })
  description: string;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'uuid', name: 'created_by' })
  created_by: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

// ── CallSession ────────────────────────────────────────────────────────
@Entity({ schema: 'service_case', name: 'call_sessions' })
@Index('IX_call_sessions_case', ['service_case_id'])
export class CallSession {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  call_id: string;

  @Column({ type: 'uuid', name: 'service_case_id' })
  service_case_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'care_request_id' })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'care_assignment_id' })
  care_assignment_id: string | null;

  @Column({ type: 'uuid', name: 'initiator_user_id' })
  initiator_user_id: string;

  @Column({ type: 'varchar', length: 10, name: 'call_type' })
  call_type: string;

  @Column({ type: 'varchar', length: 20, default: 'CREATED' })
  status: string;

  @Column({ type: 'boolean', default: false, name: 'recording_enabled' })
  recording_enabled: boolean;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'provider_adapter_ref',
  })
  provider_adapter_ref: string | null;

  @Column({ type: 'text', nullable: true, name: 'failure_reason' })
  failure_reason: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'started_at' })
  started_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'ended_at' })
  ended_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

// ── FollowUp ───────────────────────────────────────────────────────────
@Entity({ schema: 'service_case', name: 'follow_ups' })
@Index('IX_follow_ups_case', ['service_case_id'])
export class FollowUp {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  follow_up_id: string;

  @Column({ type: 'uuid', name: 'service_case_id' })
  service_case_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'care_request_id' })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'clinical_record_id' })
  clinical_record_id: string | null;

  @Column({ type: 'uuid', name: 'created_by' })
  created_by: string;

  @Column({ type: 'varchar', length: 40, name: 'follow_up_type' })
  follow_up_type: string;

  @Column({ type: 'timestamptz', nullable: true, name: 'scheduled_for' })
  scheduled_for: Date | null;

  @Column({ type: 'varchar', length: 20, default: 'SCHEDULED' })
  status: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'completed_at' })
  completed_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

// ── CareJourney ────────────────────────────────────────────────────────
@Entity({ schema: 'continuity', name: 'care_journeys' })
@Index('IX_care_journeys_patient', ['patient_user_id', 'created_at'])
export class CareJourney {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  journey_id: string;

  @Column({ type: 'uuid', name: 'patient_user_id' })
  patient_user_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'care_request_id' })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'service_case_id' })
  service_case_id: string | null;

  @Column({ type: 'varchar', length: 40, default: 'CONSULTATION' })
  journey_type: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  summary: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
