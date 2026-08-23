import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Patient } from '../user-profiles/patient.entity';
import { ActivityPlan } from './activity-plan.entity';

@Entity({ schema: 'activity', name: 'activity_daily_stats' })
@Index(
  'UQ_activity_daily_stats_patient_plan_date',
  ['patient_id', 'activity_plan_id', 'date'],
  { unique: true },
)
export class ActivityDailyStats {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid', nullable: true }) patient_id: string | null;
  @Column({ type: 'uuid' }) activity_plan_id: string;
  @Column({ type: 'date' }) date: string;
  @Column({ type: 'varchar', length: 100, default: 'UTC' }) timezone: string;
  @Column({ type: 'decimal', precision: 14, scale: 4, default: 0 })
  total_value: number;
  @Column({ type: 'int', default: 0 }) completion_count: number;
  @Column({ type: 'int', default: 0 }) skipped_count: number;
  @Column({ type: 'int', default: 0 }) missed_count: number;
  @Column({ type: 'int', default: 0 }) expected_count: number;
  @Column({ type: 'boolean', default: false }) completed: boolean;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;
  @ManyToOne(() => ActivityPlan, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'activity_plan_id' })
  activity_plan: ActivityPlan;
}
