import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { MeasurementFrequencyType } from '../../modules/measurement/enums/measurement-frequency-type.enum';
import { MeasurementPlanStatus } from '../../modules/measurement/enums/measurement-plan-status.enum';

@Entity({ schema: 'measurement', name: 'plans' })
@Index(['owner_user_id'])
@Index(['recipient_id'])
@Index(['status'])
@Index(['measurement_definition_id'])
export class MeasurementPlan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  owner_user_id: string;

  @Column({ type: 'uuid' })
  recipient_id: string;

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
  target_config: Record<string, any> | null;

  @Column({ type: 'boolean', default: true })
  reminder_enabled: boolean;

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
}
