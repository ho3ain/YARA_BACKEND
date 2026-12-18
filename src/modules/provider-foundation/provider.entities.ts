import {
  Column,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from 'typeorm';

/** Extensions of auth.users / canonical Doctor and Pharmacist, NOT identities. */
export type ProviderType = 'doctor' | 'pharmacist';
export type ApplicationState =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'REVIEW_QUEUE'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'NEEDS_CORRECTION'
  | 'REJECTED'
  | 'ESCALATED';
export type ClaimDimension =
  | 'identity'
  | 'credential'
  | 'qualification'
  | 'specialty'
  | 'subspecialty'
  | 'declared_area'
  | 'practice_location'
  | 'education'
  | 'experience'
  | 'language'
  | 'practice_center';
export type ClaimStatus =
  | 'self_declared'
  | 'suspended'
  | 'submitted'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 'expired'
  | 'revoked';

@Entity({ schema: 'user_profiles', name: 'provider_applications' })
@Index(['user_id'], { unique: true })
export class ProviderApplication {
  @PrimaryGeneratedColumn('uuid') application_id: string;
  @Column('uuid') user_id: string;
  @Column('varchar') provider_type: ProviderType;
  @Column('varchar') state: ApplicationState;
  @Column('int') version: number;
  @Column('int') revision: number;
  @Column({ type: 'int', nullable: true }) approved_revision: number | null;
  @Column('varchar') eligibility_status: 'active' | 'suspended' | 'revoked';
  @Column({ type: 'text', select: false }) draft_encrypted: string;
  @Column({ type: 'varchar', nullable: true, select: false })
  license_fingerprint: string | null;
  @Column('timestamptz') created_at: Date;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_submissions' })
@Index(['application_id', 'revision'], { unique: true })
export class ProviderSubmission {
  @PrimaryGeneratedColumn('uuid') submission_id: string;
  @Column('uuid') application_id: string;
  @Column('uuid') user_id: string;
  @Column('int') revision: number;
  @Column({ type: 'text', select: false }) payload_encrypted: string;
  @Column('varchar') fingerprint: string;
  @Column('timestamptz') submitted_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_documents' })
@Index(['user_id', 'sha256'], { unique: true })
export class ProviderDocument {
  @PrimaryGeneratedColumn('uuid') document_id: string;
  @Column('uuid') user_id: string;
  @Column('uuid') application_id: string;
  @Column('varchar') dimension: ClaimDimension;
  @Column('varchar') mime_type: string;
  @Column('int') size_bytes: number;
  @Column('varchar') sha256: string;
  @Column('varchar') processing: string;
  @Column({ type: 'text', select: false }) content_encrypted: string;
  @Column('timestamptz') created_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_claims' })
export class ProviderClaim {
  @PrimaryGeneratedColumn('uuid') claim_id: string;
  @Column('uuid') user_id: string;
  @Column('uuid') application_id: string;
  @Column('int') revision: number;
  @Column('varchar') dimension: ClaimDimension;
  @Column({ type: 'uuid', nullable: true }) catalog_entry_id: string | null;
  @Column({ type: 'int', nullable: true }) catalog_version: number | null;
  @Column({ type: 'text', select: false }) value_encrypted: string;
  @Column('uuid', { array: true }) document_ids: string[];
  @Column('varchar') status: ClaimStatus;
  @Column('varchar') provenance: string;
  @Column({ type: 'timestamptz', nullable: true }) valid_from: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) expires_at: Date | null;
  @Column({ type: 'uuid', nullable: true }) reviewed_by: string | null;
  @Column('int') version: number;
}

@Entity({ schema: 'user_profiles', name: 'provider_reviews' })
export class ProviderReview {
  @PrimaryGeneratedColumn('uuid') review_id: string;
  @Column('uuid') application_id: string;
  @Column('uuid') user_id: string;
  @Column({ type: 'uuid', nullable: true }) claim_id: string | null;
  @Column('int') revision: number;
  @Column('uuid') reviewer_id: string;
  @Column('varchar') reviewer_role: string;
  @Column('varchar') authority: string;
  @Column('varchar') previous_state: string;
  @Column('varchar') new_state: string;
  @Column('varchar') reason: string;
  @Column('varchar') evidence_source: string;
  @Column('uuid', { array: true }) document_ids: string[];
  @Column({ type: 'timestamptz', nullable: true }) valid_from: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) expires_at: Date | null;
  @Column({ type: 'uuid', nullable: true }) policy_id: string | null;
  @Column('timestamptz') created_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'professions' })
@Index(['code'], { unique: true })
@Index(['is_active', 'sort_order'])
export class ProfessionEntity {
  @PrimaryGeneratedColumn('uuid') profession_id: string;
  @Column({ type: 'varchar', length: 50, unique: true }) code: string;
  @Column({ type: 'varchar', length: 150 }) name_fa: string;
  @Column({ type: 'varchar', length: 150 }) name_en: string;
  @Column({ type: 'varchar', length: 100, unique: true }) slug: string;
  @Column({ type: 'varchar', length: 100, default: 'Stethoscope' }) icon: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) regulatory_body: string | null;
  @Column({ type: 'int', default: 0 }) sort_order: number;
  @Column({ type: 'boolean', default: true }) is_active: boolean;
  @Column('timestamptz') created_at: Date;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_licenses' })
@Index(['user_id', 'is_active', 'verification_status'])
@Index(['license_number'])
@Index(['expiry_date', 'verification_status'])
export class ProviderLicenseEntity {
  @PrimaryGeneratedColumn('uuid') license_id: string;
  @Column('uuid') user_id: string;
  @Column({ type: 'varchar', length: 50 }) profession_code: string;
  @Column({ type: 'varchar', length: 100 }) license_number: string;
  @Column({ type: 'varchar', length: 200 }) issuing_authority: string;
  @Column({ type: 'date', nullable: true }) issue_date: string | null;
  @Column({ type: 'date', nullable: true }) expiry_date: string | null;
  @Column({ type: 'varchar', length: 50, default: 'PENDING' })
  verification_status: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
  @Column({ type: 'uuid', nullable: true }) verified_by: string | null;
  @Column({ type: 'timestamptz', nullable: true }) verified_at: Date | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) verification_document_url: string | null;
  @Column({ type: 'text', nullable: true }) verification_notes: string | null;
  @Column({ type: 'boolean', default: true }) is_active: boolean;
  @Column({ type: 'text', nullable: true }) conditions_or_restrictions: string | null;
  @Column('jsonb', { default: () => "'{}'::jsonb" }) metadata: Record<string, unknown>;
  @Column({ type: 'int', default: 1 }) version: number;
  @Column('timestamptz') created_at: Date;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_qualifications' })
@Index(['user_id', 'status'])
@Index(['profession_code', 'status'])
@Index(['expiry_date', 'status'])
export class ProviderQualificationEntity {
  @PrimaryGeneratedColumn('uuid') qualification_id: string;
  @Column('uuid') user_id: string;
  @Column({ type: 'varchar', length: 50 }) profession_code: string;
  @Column({ type: 'varchar', length: 100 }) qualification_code: string;
  @Column({ type: 'varchar', length: 200 }) title_fa: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) title_en: string | null;
  @Column({ type: 'varchar', length: 200 }) issuing_institution: string;
  @Column({ type: 'varchar', length: 50, default: 'CERTIFICATE' })
  credential_type: 'BOARD_CERTIFICATION' | 'FELLOWSHIP' | 'CERTIFICATE' | 'DIPLOMA' | 'LICENSE' | 'SPECIALIZED_TRAINING';
  @Column({ type: 'date', nullable: true }) issue_date: string | null;
  @Column({ type: 'date', nullable: true }) expiry_date: string | null;
  @Column({ type: 'varchar', length: 50, default: 'PENDING' })
  status: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED';
  @Column({ type: 'uuid', nullable: true }) verified_by: string | null;
  @Column({ type: 'timestamptz', nullable: true }) verified_at: Date | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) verification_document_url: string | null;
  @Column({ type: 'text', nullable: true }) verification_notes: string | null;
  @Column('jsonb', { default: () => "'{}'::jsonb" }) metadata: Record<string, unknown>;
  @Column('timestamptz') created_at: Date;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_scope_authorizations' })
@Index(['user_id', 'status'])
@Index(['intervention_id', 'status'])
export class ProviderScopeAuthorizationEntity {
  @PrimaryGeneratedColumn('uuid') authorization_id: string;
  @Column('uuid') user_id: string;
  @Column('uuid') intervention_id: string;
  @Column({ type: 'varchar', length: 50, default: 'INDEPENDENT' })
  authorization_level: 'INDEPENDENT' | 'UNDER_SUPERVISION' | 'DELEGATED' | 'RESTRICTED';
  @Column({ type: 'uuid', nullable: true }) supervising_provider_id: string | null;
  @Column('varchar', { array: true, default: () => "'{\"CHANNEL-TEXT\",\"CHANNEL-VOICE\",\"CHANNEL-VIDEO\",\"CHANNEL-IN_PERSON\"}'::varchar(50)[]" })
  permitted_channels: string[];
  @Column('varchar', { array: true, default: () => "'{\"SETTING-CLINIC\",\"SETTING-VIRTUAL\"}'::varchar(50)[]" })
  permitted_settings: string[];
  @Column({ type: 'date', default: () => 'CURRENT_DATE' }) valid_from: string;
  @Column({ type: 'date', nullable: true }) valid_to: string | null;
  @Column({ type: 'varchar', length: 50, default: 'ACTIVE' })
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
  @Column('uuid') authorized_by: string;
  @Column('timestamptz') authorized_at: Date;
  @Column({ type: 'int', default: 1 }) version: number;
  @Column('timestamptz') created_at: Date;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_catalog' })
@Index(['kind', 'key'], { unique: true })
export class ProviderCatalogEntry {
  @PrimaryGeneratedColumn('uuid') entry_id: string;
  @Column('varchar') kind:
    | 'specialty'
    | 'subspecialty'
    | 'qualification'
    | 'declared_area'
    | 'practice_center';
  @Column('varchar') key: string;
  @Column('varchar') provider_type: ProviderType;
  @Column({ type: 'varchar', length: 50, nullable: true }) profession_code: string | null;
  @Column('varchar') label_fa: string;
  @Column('varchar') label_en: string;
  @Column({ type: 'uuid', nullable: true }) parent_id: string | null;
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" }) subspecialties: string[];
  @Column({ type: 'text', nullable: true }) scope_of_practice: string | null;
  @Column({ type: 'text', array: true, default: () => "'{}'::text[]" }) synonyms: string[];
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) translations: Record<string, unknown>;
  @Column('boolean') evidence_required: boolean;
  @Column('varchar') source_reference: string;
  @Column('varchar') status: 'draft' | 'active' | 'inactive';
  @Column('int') version: number;
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_service_requirements' })
export class ProviderServiceRequirement {
  @PrimaryGeneratedColumn('uuid') requirement_id: string;
  @Column('uuid') service_type_id: string;
  @Column('varchar') provider_type: ProviderType;
  @Column('text') description: string;
  @Column('uuid', { array: true }) required_entry_ids: string[];
  @Column('varchar') consultation_mode: string;
  @Column({ type: 'int', nullable: true }) duration_minutes: number | null;
  @Column('text', { array: true }) prerequisites: string[];
  @Column({ type: 'uuid', nullable: true }) intake_schema_id: string | null;
  @Column({ type: 'varchar', nullable: true }) safety_reference: string | null;
  @Column('varchar') source_reference: string;
  @Column('varchar') status: 'draft' | 'active' | 'inactive';
  @Column('int') version: number;
}

@Entity({ schema: 'user_profiles', name: 'provider_service_authorizations' })
@Index(['user_id', 'service_type_id'], { unique: true })
export class ProviderServiceAuthorization {
  @PrimaryGeneratedColumn('uuid') authorization_id: string;
  @Column('uuid') user_id: string;
  @Column('uuid') application_id: string;
  @Column('uuid') service_type_id: string;
  @Column('int') requirement_version: number;
  @Column('uuid', { array: true }) claim_ids: string[];
  @Column('varchar') status: 'authorized' | 'suspended' | 'revoked';
  @Column({ type: 'timestamptz', nullable: true }) expires_at: Date | null;
  @Column('uuid') approved_by: string;
  @Column('varchar') reason: string;
  @Column('int') version: number;
}

@Entity({ schema: 'user_profiles', name: 'provider_governance_policies' })
export class ProviderGovernancePolicy {
  @PrimaryGeneratedColumn('uuid') policy_id: string;
  @Column('varchar') key: string;
  @Column('int') version: number;
  @Column('jsonb') config: Record<string, unknown>;
  @Column('varchar') status: 'proposed' | 'approved' | 'retired';
  @Column({ type: 'uuid', nullable: true }) approved_by: string | null;
  @Column({ type: 'varchar', nullable: true }) approval_reference:
    string | null;
  @Column({ type: 'timestamptz', nullable: true }) approved_at: Date | null;
}

@Entity({ schema: 'user_profiles', name: 'provider_reference_revisions' })
export class ProviderReferenceRevision {
  @PrimaryGeneratedColumn('uuid') revision_id: string;
  @Column('varchar') reference_kind: 'catalog' | 'requirement';
  @Column('uuid') reference_id: string;
  @Column('int') version: number;
  @Column('jsonb') snapshot: Record<string, unknown>;
  @Column('uuid') changed_by: string;
  @Column('varchar') reason: string;
  @Column('timestamptz') created_at: Date;
}

export type PublicExperienceEntry = {
  title: string;
  organization: string;
  period: string;
  description: string;
};

@Entity({ schema: 'user_profiles', name: 'provider_public_profiles' })
export class ProviderPublicProfile {
  @PrimaryColumn({ type: 'uuid' })
  user_id: string;
  @Column('uuid') application_id: string;
  @Column('boolean') published: boolean;
  @Column('int') version: number;
  @Column('varchar') consent_text: string;
  @Column({ type: 'timestamptz', nullable: true }) consent_at: Date | null;
  @Column('varchar') headline: string;
  @Column('text') about: string;
  @Column('varchar') city: string;
  @Column('text', { array: true }) languages: string[];
  @Column('jsonb') experience: PublicExperienceEntry[];
  @Column('timestamptz') updated_at: Date;
}

@Entity({ schema: 'user_profiles', name: 'provider_public_profile_revisions' })
export class ProviderPublicProfileRevision {
  @PrimaryColumn('uuid') revision_id: string;
  @Column('uuid') user_id: string;
  @Column('int') version: number;
  @Column('jsonb') snapshot: Record<string, unknown>;
  @Column('uuid') changed_by: string;
  @Column('varchar') reason: string;
  @Column('timestamptz') created_at: Date;
}

export const PROVIDER_ENTITIES = [
  ProfessionEntity,
  ProviderLicenseEntity,
  ProviderQualificationEntity,
  ProviderScopeAuthorizationEntity,
  ProviderPublicProfile,
  ProviderPublicProfileRevision,
  ProviderReferenceRevision,
  ProviderApplication,
  ProviderSubmission,
  ProviderDocument,
  ProviderClaim,
  ProviderReview,
  ProviderCatalogEntry,
  ProviderServiceRequirement,
  ProviderServiceAuthorization,
  ProviderGovernancePolicy,
];
