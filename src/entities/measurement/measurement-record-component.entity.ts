import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { MeasurementRecord } from './measurement-record.entity';

@Entity({ schema: 'measurement', name: 'record_components' })
@Index(['measurement_record_id'])
@Index(
  'UQ_measurement_record_component_key',
  ['measurement_record_id', 'component_key'],
  { unique: true },
)
export class MeasurementRecordComponent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  measurement_record_id: string;

  @Column({ type: 'varchar', length: 50 })
  component_key: string;

  /** Raw/original value entered by the user or device. */
  @Column({ type: 'decimal', precision: 14, scale: 6 })
  value: number;

  /** Canonical converted value; only set after successful conversion. */
  @Column({ type: 'decimal', precision: 14, scale: 6 })
  normalized_value: number;

  @ManyToOne(() => MeasurementRecord, (record) => record.components, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'measurement_record_id' })
  record: MeasurementRecord;
}
