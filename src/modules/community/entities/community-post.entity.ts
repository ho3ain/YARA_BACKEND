import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PostType, PostStatus, ScientificReviewStatus } from '../constants/community.constants';

export interface PollOptionItem {
  id: string;
  text: string;
  votes_count: number;
}

export interface PollData {
  question: string;
  options: PollOptionItem[];
  ends_at?: string;
  is_closed?: boolean;
  total_votes?: number;
}

export interface ScientificReviewInfo {
  reviewer_user_id?: string;
  reviewer_name?: string;
  reviewer_specialty?: string;
  reviewed_at?: string;
  revision?: number;
  status?: ScientificReviewStatus;
  scope?: string;
  is_public_attributed?: boolean;
}

@Entity({ schema: 'community', name: 'community_posts' })
export class CommunityPostEntity {
  @PrimaryGeneratedColumn('uuid')
  post_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({ type: 'uuid' })
  author_user_id!: string;

  @Column({ type: 'varchar', length: 20, default: 'MEMBER' })
  author_role!: string;

  @Column({
    type: 'varchar',
    length: 30,
    default: PostType.POST,
  })
  post_type!: PostType;

  @Column({ type: 'varchar', length: 300, nullable: true })
  title!: string | null;

  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'text', nullable: true })
  featured_image_url!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  specialty!: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  topics!: string[];

  @Column({ type: 'int', default: 3 })
  reading_time_minutes!: number;

  @Column({
    type: 'varchar',
    length: 20,
    default: PostStatus.PUBLISHED,
  })
  status!: PostStatus;

  @Column({ type: 'boolean', default: false })
  is_pinned!: boolean;

  @Column({ type: 'boolean', default: false })
  is_comments_locked!: boolean;

  @Column({ type: 'int', default: 0 })
  comments_count!: number;

  @Column({ type: 'int', default: 0 })
  views_count!: number;

  @Column({ type: 'int', default: 0 })
  likes_count!: number;

  @Column({ type: 'int', default: 0 })
  reaction_clap_count!: number;

  @Column({ type: 'int', default: 0 })
  reaction_insight_count!: number;

  @Column({ type: 'int', default: 0 })
  reaction_heart_count!: number;

  @Column({ type: 'int', default: 0 })
  bookmarks_count!: number;

  @Column({ type: 'int', default: 0 })
  shares_count!: number;

  @Column({ type: 'jsonb', nullable: true })
  poll_data!: PollData | null;

  @Column({ type: 'jsonb', nullable: true })
  scientific_review!: ScientificReviewInfo | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  media_keys!: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  published_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  removed_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  removed_by!: string | null;

  @Column({ type: 'text', nullable: true })
  removal_reason!: string | null;
}
