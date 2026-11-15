import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import {
  ReportTargetType,
  ModerationActionType,
} from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_moderation_actions' })
export class CommunityModerationActionEntity {
  @PrimaryGeneratedColumn('uuid')
  action_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({ type: 'uuid' })
  actor_user_id!: string;

  @Column({
    type: 'varchar',
    length: 30,
  })
  target_type!: ReportTargetType;

  @Column({ type: 'uuid' })
  target_id!: string;

  @Column({
    type: 'varchar',
    length: 40,
  })
  action_type!: ModerationActionType;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'uuid', nullable: true })
  report_id!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  previous_state!: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  new_state!: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  expires_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
