import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { AppealStatus } from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_moderation_appeals' })
export class CommunityModerationAppealEntity {
  @PrimaryGeneratedColumn('uuid')
  appeal_id!: string;

  @Column({ type: 'uuid' })
  action_id!: string;

  @Column({ type: 'uuid' })
  appellant_user_id!: string;

  @Column({ type: 'text' })
  reason!: string;

  @Column({
    type: 'varchar',
    length: 30,
    default: AppealStatus.SUBMITTED,
  })
  status!: AppealStatus;

  @Column({ type: 'uuid', nullable: true })
  reviewed_by!: string | null;

  @Column({ type: 'text', nullable: true })
  decision_reason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  resolved_at!: Date | null;
}
