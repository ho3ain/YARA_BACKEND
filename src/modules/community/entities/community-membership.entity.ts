import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';
import {
  MembershipRole,
  MembershipStatus,
  MembershipJoinSource,
} from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_memberships' })
@Unique(['community_id', 'user_id'])
export class CommunityMembershipEntity {
  @PrimaryGeneratedColumn('uuid')
  membership_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: MembershipRole.MEMBER,
  })
  role!: MembershipRole;

  @Column({
    type: 'varchar',
    length: 30,
    default: MembershipStatus.ACTIVE,
  })
  status!: MembershipStatus;

  @Column({
    type: 'varchar',
    length: 30,
    default: MembershipJoinSource.DIRECT,
  })
  join_source!: MembershipJoinSource;

  @Column({ type: 'uuid', nullable: true })
  invitation_id!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  requested_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  approved_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by!: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  activated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  exit_at!: Date | null;

  @Column({ type: 'text', nullable: true })
  restriction_reason!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  restriction_expires_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
