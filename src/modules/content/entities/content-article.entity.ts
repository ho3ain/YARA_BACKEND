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

import { User } from '../../../entities/auth/user.entity';
import type {
  ContentArticleType,
  ContentBehaviorContext,
  ContentSourceKind,
} from '../enums/content-status.enum';
import { ContentSegment } from './content-segment.entity';
import { ContentArticleStatus } from '../enums/content-status.enum';
import { ContentTopic } from './content-taxonomy.entity';

/**
 * An article in the personalised content platform.
 *
 * Note what is *not* a column: medications, conditions, symptoms, goals,
 * stages, topics, tags, products, slots, journeys and the audience rules all
 * live in their own tables with real foreign keys. Free-text "medication":
 * "Aspirin" is exactly the thing that breaks a rule engine, so the article
 * keeps only editorial fields and the clinical context is linked by id.
 *
 * `language` is required and defaults to `fa`: the product ships Persian first,
 * and an article with no language cannot be matched to a reader's language.
 */
@Entity({ schema: 'content', name: 'content_article' })
@Index('UQ_content_article_slug', ['slug'], { unique: true })
@Index(['status', 'published_at'])
@Index(['main_topic_id'])
@Index(['author_user_id'])
@Index(['scheduled_at'])
export class ContentArticle {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 160 })
  slug: string;

  @Column({ type: 'varchar', length: 300 })
  title: string;

  @Column({ type: 'varchar', length: 500 })
  summary: string;

  /**
   * Editorial body. Stored as text, not HTML: the mobile app renders it with
   * its own component set, so the server does not dictate markup.
   */
  @Column({ type: 'text' })
  body: string;

  /** Media reference, only if a cover exists. No media system → no invented URL. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  cover_url: string | null;

  @Column({ type: 'int', nullable: true })
  reading_minutes: number | null;

  @Column({ type: 'varchar', length: 10, default: 'fa' })
  language: string;

  /** Guide vs. safety notice vs. one-paragraph tip: drives diversity and the gate. */
  @Column({ type: 'varchar', length: 24, default: 'GUIDE' })
  content_type: ContentArticleType;

  /**
   * Editorial intent, as codes. Ranking reads these against the reader's own
   * data (adherence, recent symptom logging) so "written for someone who is
   * struggling to stick to a regimen" is a matched signal, not a guess.
   */
  @Column({ type: 'jsonb', nullable: true })
  behavior_context: ContentBehaviorContext[] | null;

  /** Seasonal window; both null means evergreen. */
  @Column({ type: 'timestamptz', nullable: true })
  seasonal_from: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  seasonal_to: Date | null;

  @Column({
    type: 'varchar',
    length: 24,
    default: ContentArticleStatus.DRAFT,
  })
  @Index()
  status: ContentArticleStatus;

  /** Author is a real account row, so byline and RBAC share one identity. */
  @Column({ type: 'uuid', nullable: true })
  author_user_id: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author: User | null;

  @Column({ type: 'uuid', nullable: true })
  main_topic_id: string | null;

  /** Reusable audience definition this article inherits, if any. */
  @Column({ type: 'uuid', nullable: true })
  segment_id: string | null;

  @ManyToOne(() => ContentSegment, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'segment_id' })
  segment: ContentSegment | null;

  @ManyToOne(() => ContentTopic, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'main_topic_id' })
  main_topic: ContentTopic | null;

  /**
   * Health-safety review: content that talks about medication is published only
   * after a reviewer recorded a decision. `safety_reviewed_by` is the reviewer's
   * account, so the gate is attributable and not a checkbox.
   */
  @Column({ type: 'timestamptz', nullable: true })
  safety_reviewed_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  safety_reviewed_by: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  published_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  scheduled_at: Date | null;

  /**
   * Who set the schedule. The publication sweep runs without a request and the
   * audit trail needs an accountable human id on a `publish`, so the person who
   * scheduled the article is recorded as the one who published it — not a fake
   * "system" user.
   */
  @Column({ type: 'uuid', nullable: true })
  scheduled_by_user_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  archived_at: Date | null;

  /** Editorial revision counter; bumped on every accepted write. */
  @Column({ type: 'int', default: 1 })
  revision: number;

  /** Reviewer/admin notes about the last transition (no clinical data). */
  @Column({ type: 'text', nullable: true })
  status_note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Where an article's claims come from. A published health article without a
 * source is a quality-gate failure, so this is a real table (multiple rows)
 * rather than one nullable text column that gets filled with anything.
 */
@Entity({ schema: 'content', name: 'content_article_source' })
@Index(['article_id'])
export class ContentArticleSource {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  article_id: string;

  @ManyToOne(() => ContentArticle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle;

  @Column({ type: 'varchar', length: 24, default: 'GUIDELINE' })
  kind: ContentSourceKind;

  @Column({ type: 'varchar', length: 400 })
  title: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  url: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  publisher: string | null;

  @Column({ type: 'date', nullable: true })
  published_on: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
