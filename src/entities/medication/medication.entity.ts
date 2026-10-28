import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MedicationCategory } from './medication-category.entity';

/** Canonical shared medication catalog entity. */
@Entity({ schema: 'medication', name: 'medications' })
@Index(['name'])
@Index(['generic_name'])
@Index(['brand_name'])
@Index(['dosage_form'])
@Index(['strength'])
@Index(['category_id'])
export class Medication {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  medication_id: string;

  @Column({ type: 'varchar', length: 255, name: 'name' })
  name: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'generic_name',
  })
  generic_name: string | null;

  @Column({ type: 'text', nullable: true, name: 'description' })
  description: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'brand_name' })
  brand_name: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'manufacturer',
  })
  manufacturer: string | null;

  /** Canonical equivalent of legacy MedicationCatalog.form. */
  @Column({ type: 'varchar', length: 100, nullable: true, name: 'dosage_form' })
  dosage_form: string | null;

  // Combination products can carry a long multi-component strength string;
  // the reviewed reference catalog currently requires up to 220 characters.
  @Column({ type: 'varchar', length: 255, nullable: true, name: 'strength' })
  strength: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'image_url' })
  image_url: string | null;

  @Column({ type: 'text', array: true, nullable: true, name: 'warnings' })
  warnings: string[] | null;

  /** Legacy free-text category retained for non-destructive compatibility. */
  @Column({ type: 'varchar', length: 100, nullable: true, name: 'category' })
  category: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'category_id' })
  category_id: string | null;

  @ManyToOne(() => MedicationCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category_ref: MedicationCategory | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
