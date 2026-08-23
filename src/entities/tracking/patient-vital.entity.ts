import {
  Entity,
  PrimaryColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Patient } from '../user-profiles/patient.entity';

/**
 * @deprecated MeasurementRecord/MeasurementRecordComponent are canonical.
 * Retained only for non-destructive PatientVital backfill.
 * Mapping: vital_type→MeasurementDefinition.slug, value→component value,
 * unit→entered unit, recorded_at→recorded_at, vital_id→legacy_source_id.
 */
@Entity({ schema: 'tracking', name: 'patient_vitals' })
@Index(['patient_id'])
@Index(['recorded_at'])
export class PatientVital {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  vital_id: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  @Column({ type: 'varchar', length: 100, name: 'vital_type' })
  vital_type: string;

  @Column({ type: 'varchar', length: 100, name: 'value' })
  value: string;

  @Column({ type: 'varchar', length: 50, nullable: true, name: 'unit' })
  unit: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()', name: 'recorded_at' })
  recorded_at: Date;

  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;
}
