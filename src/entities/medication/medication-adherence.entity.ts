import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { AdherenceStatus } from '../../modules/medication-adherence/enums/adherence-status.enum';

@Entity({ schema: 'medication', name: 'medication_adherence' })
@Index(['patient_medication_id'])
@Index(['expected_at'])
@Index(
  'UQ_adherence_patient_expected',
  ['patient_medication_id', 'expected_at'],
  { unique: true },
)
export class MedicationAdherence {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  adherence_id: string;

  @Column({ type: 'uuid' })
  patient_medication_id: string;

  @Column({ type: 'uuid' })
  medication_plan_id: string;

  @Column({ type: 'timestamptz' })
  expected_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  taken_at: Date | null;

  @Column({
    type: 'enum',
    enum: AdherenceStatus,
  })
  status: AdherenceStatus;

  @CreateDateColumn()
  created_at: Date;
}
