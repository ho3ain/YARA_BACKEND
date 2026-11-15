import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PostType, PostStatus } from '../constants/community.constants';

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
    default: PostType.MEMBER_DISCUSSION,
  })
  post_type!: PostType;

  @Column({ type: 'varchar', length: 300, nullable: true })
  title!: string | null;

  @Column({ type: 'text' })
  body!: string;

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
