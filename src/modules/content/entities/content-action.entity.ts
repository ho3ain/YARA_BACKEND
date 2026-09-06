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

import { ContentActionKind } from '../enums/content-slot.enum';
import { ContentArticle } from './content-article.entity';

/**
 * A reusable follow-up the app can offer inside an article: start a journey,
 * create a reminder, complete a profile step, log a measurement, open a product.
 *
 * `target` is a typed reference, not a URL the client has to interpret:
 * `{ journey_id }`, `{ article_id }`, `{ medication_id }`, `{ measurement_definition_id }`
 * or, for `CUSTOM_CONTENT`, `{ title, body }`. Which keys are legal per kind is
 * validated in `ContentSlotService`, and an id that is not in the DB is refused.
 */
@Entity({ schema: 'content', name: 'content_action' })
@Index(['kind', 'enabled'])
export class ContentAction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  code: string;

  @Column({ type: 'varchar', length: 40 })
  kind: ContentActionKind;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  @Column({ type: 'jsonb', nullable: true })
  target: Record<string, unknown> | null;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

/**
 * A placement of an action inside one article.
 *
 * The MVP cap of three *enabled* slots per article is enforced in the service
 * (`MAX_ACTIVE_SLOTS_PER_ARTICLE`), and `required` decides whether the article
 * can be published when the slot's target turns out to be unavailable: a
 * mandatory product slot with no eligible product is a commercial promise the
 * app would not be able to keep.
 */
@Entity({ schema: 'content', name: 'content_action_slot' })
@Index(['article_id', 'position'])
@Index(['action_id'])
export class ContentActionSlot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  article_id: string;

  @ManyToOne(() => ContentArticle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle;

  @Column({ type: 'uuid' })
  action_id: string;

  @ManyToOne(() => ContentAction, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'action_id' })
  action: ContentAction;

  @Column({ type: 'varchar', length: 20 })
  position: string;

  @Column({ type: 'int', default: 1 })
  sort_order: number;

  /** Structured rule (same DSL) deciding whether this slot applies to the reader. */
  @Column({ type: 'jsonb', nullable: true })
  display_condition: Record<string, unknown> | null;

  /** Action to offer instead when the primary one is not eligible. */
  @Column({ type: 'uuid', nullable: true })
  fallback_action_id: string | null;

  @ManyToOne(() => ContentAction, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'fallback_action_id' })
  fallback_action: ContentAction | null;

  @Column({ type: 'boolean', default: false })
  required: boolean;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
