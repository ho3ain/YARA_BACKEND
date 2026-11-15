import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CommentStatus } from '../constants/community.constants';

@Entity({ schema: 'community', name: 'community_comments' })
export class CommunityCommentEntity {
  @PrimaryGeneratedColumn('uuid')
  comment_id!: string;

  @Column({ type: 'uuid' })
  post_id!: string;

  @Column({ type: 'uuid' })
  community_id!: string;

  @Column({ type: 'uuid' })
  author_user_id!: string;

  @Column({ type: 'uuid', nullable: true })
  parent_comment_id!: string | null;

  @Column({ type: 'int', default: 0 })
  depth!: number;

  @Column({ type: 'text' })
  body!: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: CommentStatus.PUBLISHED,
  })
  status!: CommentStatus;

  @Column({ type: 'boolean', default: false })
  is_locked!: boolean;

  @Column({ type: 'int', default: 0 })
  replies_count!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  removed_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  removed_by!: string | null;

  @Column({ type: 'text', nullable: true })
  removal_reason!: string | null;
}
