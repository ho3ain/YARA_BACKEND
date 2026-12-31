import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ schema: 'care_matching', name: 'matching_policies' })
@Index(
  'UQ_matching_policies_key_type_country_ver',
  ['policy_key', 'provider_type', 'country_code', 'version'],
  { unique: true },
)
@Check('approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by')
export class MatchingPolicy {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  policy_id: string;

  @Column({ type: 'varchar', length: 64 })
  policy_key: string;

  @Column({ type: 'varchar', length: 24 })
  provider_type: 'doctor' | 'pharmacist';

  @Column({ type: 'varchar', length: 8, default: 'IR' })
  country_code: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'boolean', default: false })
  active: boolean;

  @Column({ type: 'varchar', length: 24, default: 'SEQUENTIAL' })
  allocation_mode: string;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'DISABLED_DETERMINISTIC_ONLY',
  })
  ai_execution_mode: string;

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

@Entity({ schema: 'care_matching', name: 'provider_operational_profiles' })
export class ProviderOperationalProfile {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  op_profile_id: string;

  @Column({ type: 'uuid', unique: true })
  user_id: string;

  @Column({ type: 'varchar', length: 24 })
  provider_type: 'doctor' | 'pharmacist';

  @Column({ type: 'boolean', default: false })
  accepting_requests: boolean;

  @Column({ type: 'jsonb', default: () => '\'["text_consultation"]\'::jsonb' })
  allowed_modalities: string[];

  @Column({ type: 'jsonb', default: () => '\'["IR"]\'::jsonb' })
  allowed_country_codes: string[];

  @Column({ type: 'int', default: 10 })
  advisory_max_active_cases: number;

  @Column({ type: 'varchar', length: 64, default: 'Asia/Tehran' })
  timezone: string;

  @Column({
    type: 'jsonb',
    default: () => '\'["under_18","18_39","40_64","65_plus"]\'::jsonb',
  })
  supported_age_bands: string[];

  @Column({ type: 'jsonb', default: () => '\'["fa"]\'::jsonb' })
  supported_languages: string[];

  @Column({ type: 'boolean', default: false })
  requires_verified_specialty_for_topics: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  last_assigned_at: Date | null;

  // ── Phase 3 Final Gap Closure (Stage 1 geography + service-specific) ─
  @Column({ type: 'varchar', length: 120, nullable: true })
  service_city: string | null;

  @Column({ type: 'text', nullable: true })
  service_location_note: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  allowed_service_type_keys: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'care_matching', name: 'provider_availability_windows' })
export class ProviderAvailabilityWindow {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  window_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'int' })
  weekday: number;

  @Column({ type: 'int' })
  start_minute: number;

  @Column({ type: 'int' })
  end_minute: number;

  @Column({ type: 'varchar', length: 32, default: 'any' })
  modality: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ type: 'uuid', nullable: true })
  location_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'care_matching', name: 'provider_availability_slots' })
export class ProviderAvailabilitySlot {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  slot_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  /** Null only for legacy/care-matching rows; booking writes require a key. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  service_type_key: string | null;

  @Column({ type: 'uuid', nullable: true })
  location_id: string | null;

  @Column({ type: 'varchar', length: 32, default: 'text_consultation' })
  modality: string;

  @Column({ type: 'timestamptz' })
  starts_at: Date;

  @Column({ type: 'timestamptz' })
  ends_at: Date;

  @Column({ type: 'varchar', length: 24, default: 'AVAILABLE' })
  status: 'AVAILABLE' | 'HELD' | 'BOOKED' | 'BLOCKED' | 'EXPIRED';

  @Column({ type: 'int', default: 1 })
  capacity_total: number;

  @Column({ type: 'int', default: 0 })
  capacity_reserved: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'care_matching', name: 'care_requests' })
export class CareRequest {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  care_request_id: string;

  @Column({ type: 'varchar', length: 40, unique: true })
  request_number: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  patient_user_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  actual_patient_id: string | null;

  @Column({ type: 'varchar', length: 20, default: 'self' })
  requester_type: 'self' | 'representative';

  @Column({ type: 'uuid', nullable: true })
  representative_relationship_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  intake_session_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  matching_profile_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  topic_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_type_id: string | null;

  @Column({ type: 'varchar', length: 32 })
  request_mode: string;

  @Column({ type: 'varchar', length: 24, default: 'any_eligible' })
  requested_provider_type: 'doctor' | 'pharmacist' | 'any_eligible';

  @Column({ type: 'uuid', nullable: true })
  target_provider_user_id: string | null;

  @Column({ type: 'varchar', length: 32, default: 'text_consultation' })
  service_modality: string;

  @Column({ type: 'varchar', length: 8 })
  physical_country_code: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  physical_city: string | null;

  @Column({ type: 'varchar', length: 12, default: 'fa' })
  preferred_language: string;

  @Column({ type: 'varchar', length: 12, nullable: true })
  required_language: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  patient_age_band: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  required_specialty_key: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  pre_intake_acknowledged_at: Date | null;

  @Column({ type: 'varchar', length: 24, default: 'routine' })
  urgency_declared: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  patient_preferences: Record<string, unknown>;

  @Column({ type: 'uuid', nullable: true })
  latest_safety_assessment_id: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  safety_routing_path: string | null;

  @Column({ type: 'varchar', length: 40, default: 'DRAFT' })
  status: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  guided_routing_summary: Record<string, unknown>;

  @Column({ type: 'varchar', length: 128, nullable: true })
  idempotency_key: string | null;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'text', nullable: true })
  cancelled_reason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'care_matching', name: 'matching_runs' })
export class MatchingRun {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  run_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid' })
  safety_assessment_id: string;

  @Column({ type: 'uuid', nullable: true })
  policy_id: string | null;

  @Column({ type: 'int', default: 1 })
  policy_version: number;

  @Column({ type: 'varchar', length: 32 })
  request_mode: string;

  @Column({ type: 'varchar', length: 24, default: 'SEQUENTIAL' })
  allocation_mode: string;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'DISABLED_DETERMINISTIC_ONLY',
  })
  ai_execution_mode: string;

  @Column({ type: 'varchar', length: 32, default: 'phase3-v1' })
  engine_version: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  blind_feature_snapshot: Record<string, unknown>;

  @Column({ type: 'int', default: 0 })
  total_evaluated: number;

  @Column({ type: 'int', default: 0 })
  eligible_count: number;

  @Column({ type: 'varchar', length: 40 })
  outcome: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'care_matching', name: 'care_match_candidates' })
export class CareMatchCandidate {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  candidate_id: string;

  @Column({ type: 'uuid' })
  run_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'varchar', length: 24 })
  provider_type: 'doctor' | 'pharmacist';

  @Column({ type: 'varchar', length: 32 })
  stage_reached: string;

  @Column({ type: 'boolean' })
  eligible: boolean;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  disqualification_codes: string[];

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  clinical_relevance_score: number;

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  operational_score: number;

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  preference_score: number;

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  total_score: number;

  @Column({ type: 'int', nullable: true })
  rank_position: number | null;

  @Column({ type: 'varchar', length: 32, default: 'phase3-v1' })
  engine_version: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  explainability: Record<string, unknown>;

  @Column({ type: 'boolean', default: false })
  selected_for_shortlist: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'care_matching', name: 'care_match_offers' })
export class CareMatchOffer {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  offer_id: string;

  @Column({ type: 'uuid' })
  run_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'varchar', length: 24 })
  provider_type: 'doctor' | 'pharmacist';

  @Column({ type: 'varchar', length: 24 })
  allocation_mode: 'SEQUENTIAL' | 'SHORTLIST_PICK' | 'SPECIFIC_PROVIDER';

  @Column({ type: 'int', default: 1 })
  sequence_no: number;

  @Column({ type: 'uuid', nullable: true })
  slot_id: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  blind_card_payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 32, default: 'OFFERED' })
  status: string;

  @Column({ type: 'text', nullable: true })
  decline_reason: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  offered_at: Date;

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  provider_responded_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  patient_confirm_expires_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  patient_responded_at: Date | null;

  @Column({ type: 'int', default: 1 })
  version: number;
}

@Entity({ schema: 'care_matching', name: 'slot_reservations' })
export class SlotReservation {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  reservation_id: string;

  @Column({ type: 'uuid' })
  slot_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid', nullable: true })
  offer_id: string | null;

  @Column({ type: 'uuid' })
  reserved_for_user_id: string;

  @Column({ type: 'varchar', length: 24, default: 'HELD' })
  status: 'HELD' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  confirmed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  released_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'care_matching', name: 'care_assignments' })
export class CareAssignment {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  assignment_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid' })
  offer_id: string;

  @Column({ type: 'uuid' })
  safety_assessment_id: string;

  @Column({ type: 'uuid' })
  provider_user_id: string;

  @Column({ type: 'varchar', length: 24 })
  provider_type: 'doctor' | 'pharmacist';

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  slot_reservation_id: string | null;

  @Column({ type: 'varchar', length: 32, default: 'ASSIGNED' })
  status:
    | 'ASSIGNED'
    | 'SESSION_STARTED'
    | 'CANCELLED_PRE_SESSION'
    | 'REVOKED_BY_SAFETY';

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  pre_connection_checks: Record<string, unknown>;

  @Column({ type: 'timestamptz', nullable: true })
  pre_connection_verified_at: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  assigned_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  session_started_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelled_at: Date | null;

  @Column({ type: 'text', nullable: true })
  cancellation_reason: string | null;
}

@Entity({ schema: 'care_matching', name: 'domain_outbox_events' })
export class DomainOutboxEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  outbox_id: string;

  @Column({ type: 'varchar', length: 100 })
  event_type: string;

  @Column({ type: 'varchar', length: 40 })
  aggregate_type: string;

  @Column({ type: 'uuid' })
  aggregate_id: string;

  @Column({ type: 'uuid', nullable: true })
  care_request_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  service_case_id: string | null;

  @Column({ type: 'uuid' })
  recipient_user_id: string;

  @Column({ type: 'varchar', length: 160, unique: true })
  dedupe_key: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  correlation_id: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'dead';

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  available_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  sent_at: Date | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  last_error_code: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'care_matching', name: 'domain_outbox_attempts' })
export class DomainOutboxAttempt {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attempt_id: string;

  @Column({ type: 'uuid' })
  outbox_id: string;

  @Column({ type: 'varchar', length: 20 })
  status: 'sent' | 'failed' | 'skipped' | 'dead';

  @Column({ type: 'varchar', length: 200, nullable: true })
  error_code: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

// ── Phase 3 Final Gap Closure (§11.5 dedicated entities) ───────────────
@Entity({ schema: 'care_matching', name: 'matching_decisions' })
export class MatchingDecision {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  decision_id: string;

  @Column({ type: 'uuid' })
  run_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'varchar', length: 32 })
  decision_type: string;

  @Column({ type: 'uuid', nullable: true })
  chosen_provider_user_id: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  chosen_provider_type: string | null;

  @Column({ type: 'uuid', nullable: true })
  policy_id: string | null;

  @Column({ type: 'int', nullable: true })
  policy_version: number | null;

  @Column({ type: 'varchar', length: 32, default: 'phase3-v1' })
  engine_version: string;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'DISABLED_DETERMINISTIC_ONLY',
  })
  ai_execution_mode: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  decision_summary: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

@Entity({ schema: 'care_matching', name: 'match_events' })
export class MatchEvent {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  event_id: string;

  @Column({ type: 'uuid' })
  care_request_id: string;

  @Column({ type: 'uuid', nullable: true })
  run_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  offer_id: string | null;

  @Column({ type: 'varchar', length: 64 })
  event_type: string;

  @Column({ type: 'uuid', nullable: true })
  actor_user_id: string | null;

  @Column({ type: 'varchar', length: 40, nullable: true })
  actor_role: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 128, nullable: true })
  correlation_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

export const CARE_MATCHING_ENTITIES = [
  MatchingPolicy,
  ProviderOperationalProfile,
  ProviderAvailabilityWindow,
  ProviderAvailabilitySlot,
  CareRequest,
  MatchingRun,
  CareMatchCandidate,
  CareMatchOffer,
  SlotReservation,
  CareAssignment,
  DomainOutboxEvent,
  DomainOutboxAttempt,
  MatchingDecision,
  MatchEvent,
];
