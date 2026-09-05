import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { ConsentPurpose } from '../consent-purpose.enum';
import { ConsentSource } from '../consent-source.enum';

/**
 * One current consent state per (user, purpose).
 *
 * Why a table and not `auth.users.terms_version`/`terms_accepted_at`: those two
 * columns describe ONE scalar agreement ("the terms"), while the legal screen in
 * this product needs four independently grantable/withdrawable purposes, each
 * with its own policy text version. A single row cannot answer "when was
 * ANALYTICS withdrawn and against which version of the privacy text?", and
 * re-using `audit.medical_audit_log` for it is not possible either: an append-only
 * log is not a state store (every read would have to replay it).
 *
 * The history of changes DOES go to `MedicalAuditLog` (written by
 * `ConsentService`), so state and evidence stay where the project already puts them.
 *
 * `policy_version` is the version of the *text* the user acted on — required so a
 * changed policy can force a re-ask without rewriting the grant.
 */
@Entity({ schema: 'user_profiles', name: 'consent_grants' })
@Unique('UQ_consent_grants_user_purpose', ['user_id', 'purpose'])
@Index(['user_id'])
export class ConsentGrant {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  consent_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'varchar', length: 32 })
  purpose: ConsentPurpose;

  @Column({ type: 'boolean', default: false })
  granted: boolean;

  @Column({ type: 'varchar', length: 32, name: 'policy_version' })
  policy_version: string;

  @Column({ type: 'varchar', length: 24, name: 'source' })
  source: ConsentSource;

  @Column({ type: 'timestamptz', nullable: true, name: 'granted_at' })
  granted_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'withdrawn_at' })
  withdrawn_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
