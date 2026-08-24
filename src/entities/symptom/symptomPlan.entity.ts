import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';
import { SymptomPlanItem } from './symptomPlanItem.entity';
import { SymptomLog } from './symptomLog.entity';
import { Patient } from '../user-profiles/patient.entity';
import { User } from '../auth/user.entity';

export enum SymptomFrequencyType {
  DAILY = 'DAILY',
  EVERY_X_DAYS = 'EVERY_X_DAYS',
  WEEKLY_DAYS = 'WEEKLY_DAYS',
  AS_NEEDED = 'AS_NEEDED',
}

@Entity({ schema: 'symptom', name: 'symptom_plans' })
@Index(['patient_id'])
@Index(['created_by_user_id'])
@Index(['patient_id', 'active'])
@Check(
  'CHK_symptom_plan_baseline_range',
  '"default_baseline" IS NULL OR ("default_baseline" >= 0 AND "default_baseline" <= 10)',
)
@Check(
  'CHK_symptom_plan_cycle_on_days',
  '"cycle_on_days" IS NULL OR "cycle_on_days" > 0',
)
@Check(
  'CHK_symptom_plan_cycle_off_days',
  '"cycle_off_days" IS NULL OR "cycle_off_days" > 0',
)
export class SymptomPlan {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  plan_id: string;

  /** Canonical Health Subject (Patient). */
  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /** Authenticated User who created the plan (Actor). */
  @Column({ type: 'uuid', name: 'created_by_user_id' })
  created_by_user_id: string;

  /** @deprecated Legacy owner field retained for backfill compatibility only. */
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  /** @deprecated Ambiguous legacy profile field retained for backfill only. */
  @Column({ type: 'uuid', nullable: true })
  profile_id: string | null;

  @Column({
    type: 'enum',
    enum: SymptomFrequencyType,
  })
  frequency_type: SymptomFrequencyType;

  @Column({ type: 'json', nullable: true })
  frequency_config: any;

  /** Default baseline (0..10) applied to PlanItems that do not override. */
  @Column({ type: 'int', nullable: true, name: 'default_baseline' })
  default_baseline: number | null;

  @Column({ type: 'int', nullable: true, name: 'cycle_on_days' })
  cycle_on_days: number | null;

  @Column({ type: 'int', nullable: true, name: 'cycle_off_days' })
  cycle_off_days: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'timezone' })
  timezone: string | null;

  @Column({ default: true })
  active: boolean;

  @Column({ type: 'date' })
  start_date: string;

  @Column({ type: 'date', nullable: true })
  end_date: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'legacy_source' })
  legacy_source: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'legacy_source_id' })
  legacy_source_id: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User;

  @OneToMany(() => SymptomPlanItem, (item) => item.plan, {
    cascade: true,
  })
  items: SymptomPlanItem[];

  @OneToMany(() => SymptomLog, (log) => log.plan)
  logs: SymptomLog[];
}
