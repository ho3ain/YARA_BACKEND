import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ContentArticle } from './content-article.entity';

/**
 * Who a piece of content is for (`INCLUDE`) and who it must never reach
 * (`EXCLUDE`), written as a structured rule tree instead of SQL.
 *
 * Both effects live in one table with a discriminator. Splitting exclusion into
 * a parallel table would mean two rule dialects to validate, and the whole
 * point of an exclusion is that it is evaluated by the same engine, in the same
 * order, with the same guarantees — plus a mandatory reason, because "do not
 * show this to patients on drug X" needs to be reviewable later.
 *
 * `rule` is a validated JSON tree (see `rules/audience-rule.types.ts`). A rule
 * that references ids which do not exist is refused before it is saved, so an
 * audience can never be silently empty because of a typo.
 */
@Entity({ schema: 'content', name: 'content_audience_rule' })
@Index(['article_id'])
@Index(['effect', 'enabled'])
export class ContentAudienceRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Null on a reusable segment definition; set when it belongs to an article. */
  @Column({ type: 'uuid', nullable: true })
  article_id: string | null;

  @ManyToOne(() => ContentArticle, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle | null;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 16, default: 'INCLUDE' })
  effect: 'INCLUDE' | 'EXCLUDE';

  /** Why the exclusion exists; required when `effect` is EXCLUDE. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  reason: string | null;

  @Column({ type: 'jsonb' })
  rule: Record<string, unknown>;

  /** Rules are evaluated in ascending priority; exclusions win on ties. */
  @Column({ type: 'int', default: 100 })
  priority: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** When the tree last passed validation, and against which revision. */
  @Column({ type: 'timestamptz', nullable: true })
  validated_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
