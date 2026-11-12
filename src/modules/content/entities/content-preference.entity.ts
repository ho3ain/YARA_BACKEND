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

import { User } from '../../../entities/auth/user.entity';

export type ContentPreferenceKind =
  'SAVED' | 'HIDDEN' | 'LESS_LIKE' | 'INTERESTED';
export type ContentPreferenceTarget =
  'ARTICLE' | 'TOPIC' | 'TAG' | 'MEDICATION' | 'CONDITION';

/**
 * Durable reader signals, one row per (user, kind, target).
 *
 * `LESS_LIKE` and `HIDDEN` are preferences, not log lines: the feed subtracts
 * them before it scores anything, so pressing "کمتر ببینم" changes what arrives
 * next time instead of being an event nobody consumes. `SAVED` is a preference
 * rather than a boolean on the article because it is per reader.
 *
 * The target is always an id of an existing row, and the kind/target pairing is
 * checked in the service: an ARTICLE id in a row of target type TOPIC is a bug
 * waiting to become bad ranking.
 */
@Entity({ schema: 'content', name: 'content_user_preference' })
@Unique('UQ_content_user_preference', [
  'user_id',
  'kind',
  'target_type',
  'target_id',
])
@Index(['user_id', 'kind'])
export class ContentUserPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 16 })
  kind: ContentPreferenceKind;

  @Column({ type: 'varchar', length: 16 })
  target_type: ContentPreferenceTarget;

  @Column({ type: 'uuid' })
  target_id: string;

  /** Short structured tag from the UI (`not_relevant`, `too_advanced`), never free text. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  reason_code: string | null;

  /** Negative signals decay; this is the date they stop counting. */
  @Column({ type: 'timestamptz', nullable: true })
  expires_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * Per-reader content settings.
 *
 * `personalization_enabled` is the opt-out the architecture should have from the
 * start: switching it off makes the feed fall back to editorial order and stops
 * negative signals being written, and the flag is read from here rather than
 * inferred from the absence of rows.
 */
@Entity({ schema: 'content', name: 'content_user_settings' })
@Index('UQ_content_user_settings_user', ['user_id'], { unique: true })
export class ContentUserSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'boolean', default: true })
  personalization_enabled: boolean;

  /** Hard cap on how many times one article may be shown in a day. */
  @Column({ type: 'int', default: 3 })
  per_article_daily_cap: number;

  /** Total feed impressions per day, so a reader is not kept in a loop. */
  @Column({ type: 'int', default: 40 })
  daily_impression_cap: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
