import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const PROVIDER_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'rejected',
  'suspended',
] as const;
export type ProviderVerificationStatus =
  (typeof PROVIDER_VERIFICATION_STATUSES)[number];

/**
 * Service-specific provider state. Identity, name and license number stay in
 * the canonical `user_profiles.pharmacists` table — NO duplicate profile.
 * A general UserRole.PHARMACIST alone never grants professional answering.
 */
@Entity({ schema: 'pharmacist_services', name: 'provider_profiles' })
@Index('UQ_provider_profiles_user', ['user_id'], { unique: true })
@Index('UQ_provider_profiles_pharmacist', ['pharmacist_id'], { unique: true })
@Index('IX_provider_profiles_eligibility', [
  'verification_status',
  'accepting_cases',
])
@Check('CHK_provider_capacity_positive', '"max_active_cases" > 0')
export class PharmacistServiceProfile {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  provider_profile_id: string;
  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;
  @Column({ type: 'uuid', name: 'pharmacist_id' })
  pharmacist_id: string;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'verification_status',
  })
  verification_status: ProviderVerificationStatus;
  @Column({ type: 'boolean', default: false, name: 'accepting_cases' })
  accepting_cases: boolean;
  @Column({ type: 'boolean', default: false, name: 'free_form_enabled' })
  free_form_enabled: boolean;
  @Column({ type: 'int', name: 'max_active_cases' })
  max_active_cases: number;
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" })
  specialties: string[];
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'suspension_reason',
  })
  suspension_reason: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'verified_by' })
  verified_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'verified_at' })
  verified_at: Date | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'last_assigned_at' })
  last_assigned_at: Date | null;
  /** Settlement details are metadata only; no provider credentials or fake payout state. */
  @Column({ type: 'jsonb', nullable: true, name: 'settlement_metadata' })
  settlement_metadata: Record<string, unknown> | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'pharmacist_services', name: 'credentials' })
@Index('IX_credentials_provider_status', [
  'provider_profile_id',
  'verification_status',
])
export class PharmacistCredential {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  credential_id: string;
  @Column({ type: 'uuid', name: 'provider_profile_id' })
  provider_profile_id: string;
  @Column({ type: 'varchar', length: 80, name: 'credential_type' })
  credential_type: string;
  @Column({ type: 'varchar', length: 255, name: 'storage_key' })
  storage_key: string;
  @Column({ type: 'varchar', length: 100, name: 'mime_type' })
  mime_type: string;
  @Column({ type: 'varchar', length: 64, name: 'sha256' })
  sha256: string;
  @Column({
    type: 'varchar',
    length: 30,
    default: 'pending',
    name: 'verification_status',
  })
  verification_status: string;
  @Column({ type: 'uuid', nullable: true, name: 'verified_by' })
  verified_by: string | null;
  @Column({ type: 'timestamptz', nullable: true, name: 'verified_at' })
  verified_at: Date | null;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'rejection_reason',
  })
  rejection_reason: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Explicit Topic/Intent qualification. No capability = no assignment. */
@Entity({ schema: 'pharmacist_services', name: 'capabilities' })
@Index(
  'UQ_capabilities_provider_topic_intent',
  ['provider_profile_id', 'topic_id', 'intent_id'],
  { unique: true },
)
export class PharmacistCapability {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  capability_id: string;
  @Column({ type: 'uuid', name: 'provider_profile_id' })
  provider_profile_id: string;
  @Column({ type: 'uuid', nullable: true, name: 'topic_id' })
  topic_id: string | null;
  @Column({ type: 'uuid', nullable: true, name: 'intent_id' })
  intent_id: string | null;
  @Column({ type: 'boolean', default: true })
  active: boolean;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * Weekly windows in minutes-from-midnight. The interpreting timezone is a
 * PRODUCT CONFIG value (ServicePolicy.timezone), never an assumed constant.
 */
@Entity({ schema: 'pharmacist_services', name: 'availability' })
@Index('IX_availability_provider', ['provider_profile_id'])
@Check('CHK_availability_weekday', '"weekday" >= 0 AND "weekday" <= 6')
@Check(
  'CHK_availability_minutes',
  '"start_minute" >= 0 AND "end_minute" <= 1440 AND "end_minute" > "start_minute"',
)
export class PharmacistAvailability {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  availability_id: string;
  @Column({ type: 'uuid', name: 'provider_profile_id' })
  provider_profile_id: string;
  @Column({ type: 'int' })
  weekday: number;
  @Column({ type: 'int', name: 'start_minute' })
  start_minute: number;
  @Column({ type: 'int', name: 'end_minute' })
  end_minute: number;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

export const ASSIGNMENT_OFFER_STATUSES = [
  'offered',
  'accepted',
  'rejected',
  'expired',
  'superseded',
] as const;
export type AssignmentOfferStatus = (typeof ASSIGNMENT_OFFER_STATUSES)[number];

@Entity({ schema: 'pharmacist_services', name: 'assignment_offers' })
@Index('IX_assignment_offers_case_status', ['case_id', 'status'])
@Index('IX_assignment_offers_provider_status', ['provider_user_id', 'status'])
@Index('UQ_assignment_offers_active_case', ['case_id'], {
  unique: true,
  where: `"status" = 'offered'`,
})
export class AssignmentOffer {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  offer_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', name: 'provider_user_id' })
  provider_user_id: string;
  @Column({ type: 'uuid', name: 'provider_profile_id' })
  provider_profile_id: string;
  @Column({ type: 'varchar', length: 30, default: 'offered' })
  status: AssignmentOfferStatus;
  @Column({ type: 'int' })
  score: number;
  /** Auditable, explainable ranking reasons (no PHI). */
  @Column({
    type: 'jsonb',
    default: () => "'{}'::jsonb",
    name: 'selection_reason',
  })
  selection_reason: Record<string, unknown>;
  @Column({ type: 'boolean', default: false, name: 'manual' })
  manual: boolean;
  @Column({
    type: 'varchar',
    length: 200,
    nullable: true,
    name: 'rejection_reason',
  })
  rejection_reason: string | null;
  @Column({ type: 'timestamptz', name: 'expires_at' })
  expires_at: Date;
  @Column({ type: 'timestamptz', nullable: true, name: 'resolved_at' })
  resolved_at: Date | null;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** Every ranking decision, including rejected candidates, is explainable. */
@Entity({ schema: 'pharmacist_services', name: 'assignment_attempts' })
@Index('IX_assignment_attempts_case', ['case_id', 'created_at'])
export class AssignmentAttempt {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  attempt_id: string;
  @Column({ type: 'uuid', name: 'case_id' })
  case_id: string;
  @Column({ type: 'uuid', nullable: true, name: 'provider_user_id' })
  provider_user_id: string | null;
  @Column({ type: 'int' })
  score: number;
  @Column({ type: 'boolean', name: 'eligible' })
  eligible: boolean;
  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'disqualification_code',
  })
  disqualification_code: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  factors: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
