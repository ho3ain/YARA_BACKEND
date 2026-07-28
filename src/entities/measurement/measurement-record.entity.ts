import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { MeasurementSource } from '../../modules/measurement/enums/measurement-source.enum';

@Entity({ schema: 'measurement', name: 'records' })
@Index(['owner_user_id'])
@Index(['recipient_id'])
@Index(['measurement_definition_id'])
@Index(['recorded_at'])
@Index(['measurement_plan_id'])
export class MeasurementRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  measurement_plan_id: string | null;

  @Column({ type: 'uuid' })
  measurement_definition_id: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid' })
  recipient_id: string;

  @Column({ type: 'timestamptz' })
  recorded_at: Date;

  @Column({ type: 'enum', enum: MeasurementSource })
  source: MeasurementSource;

  @Column({ type: 'varchar', length: 20 })
  entered_unit_code: string;

  @Column({ type: 'varchar', length: 20 })
  normalized_unit_code: string;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
