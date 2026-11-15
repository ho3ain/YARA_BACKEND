import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';

@Entity({ schema: 'community', name: 'notification_preferences' })
@Unique(['user_id', 'community_id'])
export class CommunityNotificationPreferenceEntity {
  @PrimaryGeneratedColumn('uuid')
  preference_id!: string;

  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({ type: 'uuid', nullable: true })
  community_id!: string | null;

  @Column({ type: 'boolean', default: true })
  announcements_enabled!: boolean;

  @Column({ type: 'boolean', default: true })
  educational_enabled!: boolean;

  @Column({ type: 'boolean', default: true })
  comments_enabled!: boolean;

  @Column({ type: 'boolean', default: true })
  mentions_enabled!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
