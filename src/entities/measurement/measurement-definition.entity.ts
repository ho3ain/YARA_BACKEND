import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { MeasurementCategory } from '../../modules/measurement/enums/measurement-category.enum';
import { MeasurementValueType } from '../../modules/measurement/enums/measurement-value-type.enum';

@Entity({ schema: 'measurement', name: 'definitions' })
@Index(['slug'], { unique: true })
@Index(['category'])
export class MeasurementDefinition {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  slug: string;

  @Column({ type: 'varchar', length: 255 })
  display_name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'enum', enum: MeasurementCategory })
  category: MeasurementCategory;

  @Column({ type: 'enum', enum: MeasurementValueType })
  value_type: MeasurementValueType;

  @Column({ type: 'varchar', length: 20 })
  default_unit_code: string;

  @Column({ type: 'text', array: true })
  allowed_unit_codes: string[];

  @Column({ type: 'boolean', default: false })
  supports_goal: boolean;

  @Column({ type: 'boolean', default: true })
  supports_reminder: boolean;

  @Column({ type: 'boolean', default: true })
  supports_notes: boolean;

  @Column({ type: 'boolean', default: false })
  is_popular: boolean;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'text', array: true, nullable: true })
  search_keywords: string[] | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
