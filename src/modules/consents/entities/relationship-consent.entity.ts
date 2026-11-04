import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type RelationshipConsentStatus = 'granted' | 'withdrawn' | 'superseded';

/** Consent evidence is per Connection; it never replaces its current permissions. */
@Entity({ schema: 'user_profiles', name: 'relationship_consents' })
@Index('UQ_relationship_consent_revision', ['relationship_id', 'revision'], {
  unique: true,
})
@Index('UQ_relationship_consent_current', ['relationship_id'], {
  unique: true,
  where: `"status" = 'granted'`,
})
export class RelationshipConsent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  relationship_id: string;

  @Column({ type: 'uuid' })
  subject_user_id: string;

  @Column({ type: 'uuid' })
  actor_user_id: string;

  @Column({ type: 'int' })
  revision: number;

  @Column({ type: 'varchar', length: 32 })
  policy_version: string;

  @Column({ type: 'text', array: true })
  permission_snapshot: string[];

  @Column({ type: 'varchar', length: 16 })
  status: RelationshipConsentStatus;

  @Column({ type: 'timestamptz' })
  granted_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revoked_at: Date | null;

  @Column({ type: 'uuid' })
  granted_by: string;

  @Column({ type: 'uuid', nullable: true })
  revoked_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
