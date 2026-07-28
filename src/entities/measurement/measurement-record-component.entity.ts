import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity({ schema: 'measurement', name: 'record_components' })
@Index(['measurement_record_id'])
export class MeasurementRecordComponent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  measurement_record_id: string;

  @Column({ type: 'varchar', length: 50 })
  component_key: string;

  @Column({ type: 'decimal', precision: 14, scale: 6 })
  value: number;

  @Column({ type: 'decimal', precision: 14, scale: 6, nullable: true })
  normalized_value: number | null;
}
