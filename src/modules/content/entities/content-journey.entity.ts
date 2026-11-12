import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { ContentArticle } from './content-article.entity';

/**
 * A reusable care path — "کنترل بهتر مصرف دارو" with steps on day 1, 3, 7, 14,
 * 30 — that several articles may point at. It is its own aggregate rather than
 * a field on an article, because the reader's progress belongs to the journey,
 * not to whichever card they happened to open.
 */
@Entity({ schema: 'content', name: 'content_journey' })
@Index('UQ_content_journey_slug', ['slug'], { unique: true })
export class ContentJourney {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 160 })
  slug: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 10, default: 'fa' })
  language: string;

  @Column({ type: 'varchar', length: 16, default: 'DRAFT' })
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * One step of a journey, offset from the enrolment day.
 *
 * A step points at exactly one thing — an article, an action or a product —
 * and the shape is checked by the service. Two targets filled in is an
 * ambiguous instruction for the reader, so it is rejected, not resolved.
 */
@Entity({ schema: 'content', name: 'content_journey_step' })
@Index(['journey_id', 'day_offset'])
export class ContentJourneyStep {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  journey_id: string;

  @ManyToOne(() => ContentJourney, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'journey_id' })
  journey: ContentJourney;

  @Column({ type: 'int' })
  day_offset: number;

  @Column({ type: 'int', default: 1 })
  sort_order: number;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 24 })
  kind:
    | 'ARTICLE'
    | 'ACTION'
    | 'PRODUCT'
    | 'TREATMENT'
    | 'REMINDER'
    | 'HEALTH_RECORD';

  @Column({ type: 'uuid', nullable: true })
  article_id: string | null;

  @ManyToOne(() => ContentArticle, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle | null;

  @Column({ type: 'jsonb', nullable: true })
  target: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/** An article is linked to a journey; the journey stays reusable and ordered. */
@Entity({ schema: 'content', name: 'content_article_journey' })
@Unique('UQ_content_article_journey', ['article_id', 'journey_id'])
@Index(['journey_id'])
export class ContentArticleJourney {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  article_id: string;

  @ManyToOne(() => ContentArticle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle;

  @Column({ type: 'uuid' })
  journey_id: string;

  @ManyToOne(() => ContentJourney, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'journey_id' })
  journey: ContentJourney;

  @Column({ type: 'int', default: 1 })
  sort_order: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

/**
 * The reader's enrolment in a journey and the progress along it.
 *
 * `anchor_date` is what the day offsets are measured against. It is stored, not
 * recomputed from `created_at`, so a step that is completed late still belongs
 * to the day it was scheduled for.
 */
@Entity({ schema: 'content', name: 'content_journey_enrollment' })
@Unique('UQ_content_journey_enrollment', ['journey_id', 'user_id'])
@Index(['user_id', 'status'])
export class ContentJourneyEnrollment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  journey_id: string;

  @ManyToOne(() => ContentJourney, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'journey_id' })
  journey: ContentJourney;

  @Column({ type: 'uuid' })
  user_id: string;

  /** Populated only when the reader is a patient, for reporting by care team. */
  @Column({ type: 'uuid', nullable: true })
  patient_id: string | null;

  @Column({ type: 'date' })
  anchor_date: Date;

  @Column({ type: 'varchar', length: 16, default: 'ACTIVE' })
  status: 'ACTIVE' | 'COMPLETED' | 'ABANDONED';

  @Column({ type: 'timestamptz', nullable: true })
  completed_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

@Entity({ schema: 'content', name: 'content_journey_progress' })
@Unique('UQ_content_journey_progress', ['enrollment_id', 'step_id'])
@Index(['enrollment_id'])
export class ContentJourneyProgress {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  enrollment_id: string;

  @ManyToOne(() => ContentJourneyEnrollment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'enrollment_id' })
  enrollment: ContentJourneyEnrollment;

  @Column({ type: 'uuid' })
  step_id: string;

  @ManyToOne(() => ContentJourneyStep, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'step_id' })
  step: ContentJourneyStep;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  completed_at: Date;

  /** True when the step was finished on its scheduled day, for honest streaks. */
  @Column({ type: 'boolean', default: false })
  on_schedule: boolean;
}
