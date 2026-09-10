import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Organization } from './organization.entity';

/**
 * Membership: the actor→organization relation (OPS-012, model locked in the
 * Phase 0.5 organization contract). The database enforces ONE membership per
 * (organization, user) and the two-state status vocabulary; the service owns
 * the per-kind role vocabulary and the lifecycle rules.
 *
 * Authorization reads live state only: a member counts if and only if
 * `status = 'active'` AND `ended_at IS NULL`. Suspension is therefore an
 * immediate zero-access flip (the guard resolves per request), and removal
 * stamps `ended_at` while the row stays as history.
 */
export const MEMBER_STATUSES = ['active', 'suspended'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

@Entity({ schema: 'organization', name: 'organization_member' })
@Index('IX_organization_member_user_status', ['user_id', 'status'])
@Index('IX_organization_member_org_role', ['organization_id', 'role_in_org'])
@Check('CHK_organization_member_status', `"status" IN ('active', 'suspended')`)
@Check(
  'CHK_organization_member_role',
  `"role_in_org" IN ('owner', 'pharmacist', 'staff', 'agent', 'supervisor', 'admin')`,
)
export class OrganizationMember {
  @PrimaryGeneratedColumn('uuid', { name: 'member_id' })
  member_id: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organization_id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  user_id: string;

  @Column({ type: 'varchar', length: 30, name: 'role_in_org' })
  role_in_org: string;

  @Column({ type: 'varchar', length: 30, default: 'active' })
  status: MemberStatus;

  @Column({ type: 'uuid', nullable: true, name: 'invited_by' })
  invited_by: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'joined_at' })
  joined_at: Date;

  /** Set when the membership ends (removal). Null while a member. */
  @Column({ type: 'timestamptz', nullable: true, name: 'ended_at' })
  ended_at: Date | null;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;
}
