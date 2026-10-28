import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MeasurementFrequencyType } from '../../modules/measurement/enums/measurement-frequency-type.enum';
import { MeasurementPlanStatus } from '../../modules/measurement/enums/measurement-plan-status.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { MeasurementDefinition } from './measurement-definition.entity';
import { MeasurementUnit } from './measurement-unit.entity';

@Entity({ schema: 'measurement', name: 'plans' })
@Index(['created_by_user_id'])
@Index(['patient_id'])
@Index(['owner_user_id'])
@Index(['recipient_id'])
@Index(['status'])
@Index(['measurement_definition_id'])
export class MeasurementPlan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  created_by_user_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  patient_id: string | null;

  /** @deprecated Legacy actor field retained for backfill. */
  @Column({ type: 'uuid', nullable: true })
  owner_user_id: string | null;

  /** @deprecated MeasurementRecipient adapter retained for backfill. */
  @Column({ type: 'uuid', nullable: true })
  recipient_id: string | null;

  @Column({ type: 'uuid' })
  measurement_definition_id: string;

  @Column({ type: 'enum', enum: MeasurementFrequencyType })
  frequency_type: MeasurementFrequencyType;

  @Column({ type: 'int', nullable: true })
  every_x_days: number | null;

  @Column({ type: 'int', array: true, nullable: true })
  week_days: number[] | null;

  @Column({ type: 'varchar', array: true, nullable: true })
  times_of_day: string[] | null;

  @Column({ type: 'varchar', length: 20 })
  selected_unit_code: string;

  @Column({ type: 'jsonb', nullable: true })
  target_config: Record<string, unknown> | null;

  @Column({ type: 'boolean', default: true })
  reminder_enabled: boolean;

  /** First local calendar day on which this plan may generate reminders. */
  @Column({ type: 'date', nullable: true })
  start_date: string | null;

  @Column({
    type: 'enum',
    enum: MeasurementPlanStatus,
    default: MeasurementPlanStatus.ACTIVE,
  })
  status: MeasurementPlanStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User | null;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;

  @ManyToOne(() => MeasurementDefinition, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'measurement_definition_id' })
  measurement_definition: MeasurementDefinition;

  @ManyToOne(() => MeasurementUnit, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'selected_unit_code',
    referencedColumnName: 'code',
  })
  selected_unit: MeasurementUnit;
}
