import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { MedicationCategory } from './medication-category.entity';

/**
 * @deprecated `Medication` is the canonical catalog. This entity/table is kept
 * temporarily for non-destructive legacy backfill and must not gain new runtime
 * consumers.
 */
@Entity({ schema: 'medication', name: 'medication_catalog' })
@Index(['name'])
@Index(['category_id'])
export class MedicationCatalog {
  @PrimaryGeneratedColumn('uuid')
  medication_id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  generic_name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  strength: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  form: string;

  @Column({ type: 'uuid', nullable: true })
  category_id: string | null;

  @ManyToOne(() => MedicationCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category?: MedicationCategory | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
