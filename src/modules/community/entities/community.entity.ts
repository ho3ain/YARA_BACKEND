import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  CommunityAccessMode,
  CommunityStatus,
} from '../constants/community.constants';

@Entity({ schema: 'community', name: 'communities' })
export class CommunityEntity {
  @PrimaryGeneratedColumn('uuid')
  community_id!: string;

  @Column({ type: 'uuid' })
  provider_user_id!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'varchar', length: 180, unique: true })
  slug!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 80, default: 'GENERAL_HEALTH' })
  category!: string;

  @Column({ type: 'varchar', length: 10, default: 'fa' })
  language!: string;

  @Column({ type: 'varchar', length: 64, default: 'Asia/Tehran' })
  timezone!: string;

  @Column({
    type: 'varchar',
    length: 30,
    default: CommunityAccessMode.PUBLIC,
  })
  access_mode!: CommunityAccessMode;

  @Column({
    type: 'varchar',
    length: 30,
    default: CommunityStatus.DRAFT,
  })
  status!: CommunityStatus;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  rules!: Array<{ id: string; title: string; description: string }>;

  @Column({ type: 'varchar', length: 255, nullable: true })
  avatar_key!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  cover_key!: string | null;

  @Column({ type: 'int', default: 0 })
  member_count!: number;

  @Column({ type: 'int', default: 0 })
  post_count!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  submitted_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  approved_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  approved_by!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  activated_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  paused_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  suspended_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  suspended_by!: string | null;

  @Column({ type: 'text', nullable: true })
  suspension_reason!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at!: Date | null;
}
