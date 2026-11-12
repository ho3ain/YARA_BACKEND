import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  Unique,
} from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { ContentArticle } from './content-article.entity';
import { ContentActionSlot } from './content-action.entity';

/**
 * Article ↔ product, where "product" is the one real catalogue this system has:
 * a row in `medication.medications`, available through `pharmacy.pharmacy_inventory`.
 *
 * There is no commerce table to point at, so nothing pretends there is: no
 * price, no margin, no cart. Whether such an article may show the product at
 * all is decided by the stock of that medication at an active pharmacy (and,
 * when the reader has a pharmacy of record, that one first) — see
 * `ContentProductService`. Ranking never reads this table to promote anything;
 * it only uses eligibility, which is a safety/availability fact, not a
 * commercial one.
 */
@Entity({ schema: 'content', name: 'content_product' })
@Unique('UQ_content_product_article_medication', [
  'article_id',
  'medication_id',
])
@Index(['medication_id'])
@Index(['slot_id'])
export class ContentProduct {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  article_id: string;

  @ManyToOne(() => ContentArticle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id' })
  article: ContentArticle;

  @Column({ type: 'uuid', nullable: true })
  slot_id: string | null;

  @ManyToOne(() => ContentActionSlot, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'slot_id' })
  slot: ContentActionSlot | null;

  @Column({ type: 'uuid' })
  medication_id: string;

  @ManyToOne(() => Medication, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;

  @Column({ type: 'int', default: 1 })
  sort_order: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
