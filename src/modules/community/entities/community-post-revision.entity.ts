import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { BlogBlock } from '../domain/content-blocks';
import { ScientificReference } from '../services/community-references.service';
import { PostSeoData } from './community-post.entity';

@Entity({ schema: 'community', name: 'community_post_revisions' })
export class CommunityPostRevisionEntity {
  @PrimaryGeneratedColumn('uuid')
  revision_id!: string;

  @Column({ type: 'uuid' })
  post_id!: string;

  @Column({ type: 'uuid' })
  author_user_id!: string;

  @Column({ type: 'int', default: 1 })
  revision_number!: number;

  @Column({ type: 'varchar', length: 300, nullable: true })
  title!: string | null;

  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'jsonb', nullable: true })
  blocks_data!: BlogBlock[] | null;

  @Column({ type: 'jsonb', nullable: true })
  references_data!: ScientificReference[] | null;

  @Column({ type: 'jsonb', nullable: true })
  seo_data!: PostSeoData | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  edit_summary!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
