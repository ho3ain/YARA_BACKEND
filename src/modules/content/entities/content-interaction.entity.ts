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
import { ContentCampaign } from './content-campaign.entity';
import {
  ContentJourneyEnrollment,
  ContentJourneyStep,
} from './content-journey.entity';
import { ContentActionSlot } from './content-action.entity';
import { ContentInteractionKind } from '../enums/content-interaction.enum';

/**
 * What a reader did with content — the only input the personalisation engine is
 * allowed to learn from, and the reason `LESS_LIKE_THIS` and `NOT_HELPFUL` have
 * somewhere to land.
 *
 * Deliberately narrow, in two ways:
 *  - No free-text field and no clinical value. An analytics row must not become
 *    a place where a symptom note or a dosage ends up; if the reader's state is
 *    needed, the engine reads the clinical tables through the audience subject,
 *    it does not copy them in here.
 *  - `dedupe_key` carries a database-backed uniqueness contract
 *    (`UQ_content_interaction_dedupe`), so a client that retries a request or a
 *    user who scrolls the same card forty times cannot grow this table without
 *    bound. Repeat events raise `count` and `last_occurred_at` instead.
 */
@Entity({ schema: 'content', name: 'content_interaction' })
@Index(['user_id', 'kind', 'occurred_at'])
@Index(['article_id', 'kind'])
@Index(['campaign_id', 'kind'])
@Unique('UQ_content_interaction_dedupe', ['user_id', 'dedupe_key'])
export class ContentInteraction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'uuid', nullable: true })
  article_id: string | null;

  @ManyToOne(() => ContentArticle, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle | null;

  /** Set on the three campaign kinds; null on every article interaction. */
  @Column({ type: 'uuid', nullable: true })
  campaign_id: string | null;

  @ManyToOne(() => ContentCampaign, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'campaign_id' })
  campaign: ContentCampaign | null;

  @Column({ type: 'uuid', nullable: true })
  slot_id: string | null;

  @ManyToOne(() => ContentActionSlot, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'slot_id' })
  slot: ContentActionSlot | null;

  @Column({ type: 'uuid', nullable: true })
  enrollment_id: string | null;

  @ManyToOne(() => ContentJourneyEnrollment, {
    nullable: true,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'enrollment_id' })
  enrollment: ContentJourneyEnrollment | null;

  @Column({ type: 'uuid', nullable: true })
  step_id: string | null;

  @ManyToOne(() => ContentJourneyStep, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'step_id' })
  step: ContentJourneyStep | null;

  @Column({ type: 'varchar', length: 32 })
  kind: ContentInteractionKind;

  /** Surface the event came from, so a feed impression is not a detail read. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  surface: string | null;

  /** The reason code the item was served with, when there was one. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  reason_code: string | null;

  /** Where in the list the card sat, for position-aware learning later. */
  @Column({ type: 'int', nullable: true })
  position: number | null;

  /**
   * Composed by the service: `state:<kind>:<target>` for a state-like kind and
   * `day:<kind>:<target>:<yyyy-mm-dd>` for a repeatable one. A null value means
   * "not deduplicated", which is reserved for events that are already unique by
   * construction (a journey step completion carries a step id).
   */
  @Column({ type: 'varchar', length: 160, nullable: true })
  dedupe_key: string | null;

  @Column({ type: 'int', default: 1 })
  count: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  occurred_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  last_occurred_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
