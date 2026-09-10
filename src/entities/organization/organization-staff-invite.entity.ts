import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { Organization } from './organization.entity';

/**
 * OPS-062 — pharmacy staff invite. A MIRROR of the caregiver-invite pattern
 * (email + single-use token + expiry + status vocabulary) that REUSES the
 * existing connection_requests token machinery (ConnectionCodeService:
 * opaque token, SHA-256-only storage, constant-time-safe verification) —
 * no third token mechanism. The accept flow creates a REAL
 * `organization_member` row through OrganizationService (OPS-012 rules),
 * never a parallel membership.
 *
 * `owner` is intentionally outside the invitable role CHECK: ownership
 * transfer is a governed OPS-012 path, not a self-serve invite.
 */
export const STAFF_INVITE_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'expired',
] as const;
export type StaffInviteStatus = (typeof STAFF_INVITE_STATUSES)[number];

/** The locked pharmacy vocabulary minus `owner` (transfer-only, see above). */
export const INVITABLE_STAFF_ROLES = ['pharmacist', 'staff'] as const;

@Entity({ schema: 'organization', name: 'staff_invites' })
@Index('IX_staff_invites_org_status', ['organization_id', 'status'])
export class OrganizationStaffInvite {
  @PrimaryGeneratedColumn('uuid', { name: 'invite_id' })
  invite_id: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organization_id: string;

  @Column({ type: 'varchar', length: 255 })
  email: string;

  /** SHA-256 of the opaque token — plaintext is NEVER stored. */
  @Column({ type: 'varchar', length: 64, unique: true, name: 'token_hash' })
  token_hash: string;

  @Column({ type: 'varchar', length: 30, name: 'role_in_org' })
  role_in_org: string;

  @Column({ type: 'varchar', length: 30, default: 'pending' })
  status: StaffInviteStatus;

  @Column({ type: 'uuid', name: 'invited_by' })
  invited_by: string;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expires_at: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'accepted_at' })
  accepted_at: Date | null;

  @Column({ type: 'uuid', nullable: true, name: 'accepted_by' })
  accepted_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;
}
