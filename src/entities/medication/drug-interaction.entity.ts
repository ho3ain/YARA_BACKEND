import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Index,
  Check,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Medication } from './medication.entity';

export enum DrugInteractionSeverity {
  LOW = 'LOW',
  MODERATE = 'MODERATE',
  HIGH = 'HIGH',
}

@Entity('drug_interactions')
@Index(
  'UQ_drug_interactions_canonical_pair',
  ['medication_a_id', 'medication_b_id'],
  { unique: true },
)
@Check(
  'CHK_drug_interactions_canonical_order',
  '"medication_a_id" < "medication_b_id"',
)
export class DrugInteraction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  medication_a_id: string;

  @Column('uuid')
  medication_b_id: string;

  @ManyToOne(() => Medication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medication_a_id' })
  medication_a: Medication;

  @ManyToOne(() => Medication, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medication_b_id' })
  medication_b: Medication;

  @Column({
    type: 'enum',
    enum: DrugInteractionSeverity,
  })
  severity: DrugInteractionSeverity;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
