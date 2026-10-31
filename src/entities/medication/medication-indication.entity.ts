import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Medication } from './medication.entity';
import { MedicalCondition } from './medical-condition.entity';

/** Curated catalog association, not a diagnosis or patient-specific recommendation. */
@Entity({ schema: 'medication', name: 'medication_indications' })
@Index('IDX_medication_indications_condition', ['condition_id'])
export class MedicationIndication {
  @PrimaryColumn({ type: 'uuid' })
  medication_id: string;

  @PrimaryColumn({ type: 'uuid' })
  condition_id: string;

  @Column({ type: 'text' })
  source_reference: string;

  @Column({ type: 'varchar', length: 255 })
  reviewed_by: string;

  @Column({ type: 'timestamptz' })
  reviewed_at: Date;

  @ManyToOne(() => Medication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medication_id' })
  medication: Medication;

  @ManyToOne(() => MedicalCondition, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'condition_id' })
  condition: MedicalCondition;
}
