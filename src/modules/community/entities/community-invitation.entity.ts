import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { InvitationStatus } from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_invitations' })
export class CommunityInvitationEntity {
  @PrimaryGeneratedColumn('uuid')
  invitation_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({ type: 'uuid' })
  inviter_user_id!: string;

  @Column({ type: 'uuid', nullable: true })
  invitee_user_id!: string | null;

  @Column({ type: 'varchar', length: 64, unique: true })
  invite_code!: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: InvitationStatus.PENDING,
  })
  status!: InvitationStatus;

  @Column({ type: 'timestamptz' })
  expires_at!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  accepted_at!: Date | null;
}
