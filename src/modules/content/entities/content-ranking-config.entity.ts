import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Scoring weights, kept where they can be reviewed: one row per scope in the
 * database, read by the ranking service, with defaults in code for the case
 * where the table is empty.
 *
 * The client never sends weights and never applies them. That is what makes the
 * ordering promise reviewable — "health relevance outranks product relevance" is
 * a property of these numbers and of the pipeline that uses them, and a test can
 * fail if someone tilts them towards commerce.
 *
 * There is no `margin`, `price` or `revenue` field anywhere in this shape,
 * because those columns do not exist in the database; the last weight is the
 * product-eligibility nudge and it is deliberately the smallest.
 */
@Entity({ schema: 'content', name: 'content_ranking_config' })
@Unique('UQ_content_ranking_config_scope', ['scope', 'scope_value'])
@Index(['enabled'])
export class ContentRankingConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16, default: 'GLOBAL' })
  scope: 'GLOBAL' | 'ROLE' | 'TOPIC';

  /** user role or topic id, depending on `scope`; null for GLOBAL. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  scope_value: string | null;

  @Column({ type: 'jsonb', nullable: true })
  weights: Record<string, number> | null;

  @Column({ type: 'int', default: 2 })
  diversity_max_per_topic: number;

  /**
   * How many slots one article may show at once. It is a number in the database
   * rather than a constant in the code because "three, and only three, forever"
   * is a product guess: the same engine has to serve a video slot or a section
   * placement later without a rewrite, and the only thing that must never change
   * is that the backend is the one enforcing whatever the number is.
   */
  @Column({ type: 'int', default: 3 })
  max_active_slots: number;

  @Column({ type: 'int', default: 2 })
  diversity_max_per_content_type: number;

  /** Days during which an already-impressed article is held back. */
  @Column({ type: 'int', default: 3 })
  seen_cooldown_days: number;

  /** Days during which a hidden or less-liked article is never offered. */
  @Column({ type: 'int', default: 30 })
  suppression_days: number;

  /** Half-life, in days, for the recency component. */
  @Column({ type: 'float', default: 14 })
  recency_half_life_days: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
