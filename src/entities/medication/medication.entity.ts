import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity({ schema: 'medication', name: 'medications' })
@Index(['name'])
@Index(['brand_name'])
@Index(['dosage_form'])
@Index(['strength'])
export class Medication {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  medication_id: string;

  @Column({ type: 'varchar', length: 255, name: 'name' })
  name: string;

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

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'dosage_form' })
  dosage_form: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'strength' })
  strength: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'image_url' })
  image_url: string | null;

  @Column({ type: 'text', array: true, nullable: true, name: 'warnings' })
  warnings: string[] | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'category' })
  category: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
