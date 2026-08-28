import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  Index,
  JoinColumn,
  Unique,
  Check,
} from 'typeorm';
import { SymptomPlan } from './symptomPlan.entity';
import { SymptomLogItem } from './symptomLogItem.entity';
import { Patient } from '../user-profiles/patient.entity';
import { User } from '../auth/user.entity';

@Entity({ schema: 'symptom', name: 'symptom_logs' })
@Index(['patient_id', 'logged_at'])
@Index(['plan_id'])
@Index(['recorded_by_user_id'])
/**
 * One log per (patient, plan, calendar day in patient timezone).
 * Day key is the canonical day bucket so the same patient cannot submit
 * two separate logs for the same plan on the same local day.
 */
@Unique('UQ_symptom_log_patient_plan_day', [
  'patient_id',
  'plan_id',
  'log_day',
])
@Check(
  'CHK_symptom_log_mood_range',
  '"mood_score" IS NULL OR ("mood_score" >= 0 AND "mood_score" <= 10)',
)
@Check(
  'CHK_symptom_log_day_format',
  'CAST("log_day" AS TEXT) ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\'',
)
export class SymptomLog {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  log_id: string;

  @Column({ type: 'uuid', name: 'plan_id' })
  plan_id: string;

  /** Canonical Health Subject. */
  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /** Authenticated User who recorded the log (Actor). */
  @Column({ type: 'uuid', name: 'recorded_by_user_id' })
  recorded_by_user_id: string;

  /** @deprecated Legacy owner field retained for backfill only. */
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  /** @deprecated Ambiguous legacy profile field retained for backfill only. */
  @Column({ type: 'uuid', nullable: true })
  profile_id: string | null;

  @Column({ type: 'timestamptz' })
  logged_at: Date;

  /**
   * Canonical day bucket (YYYY-MM-DD) computed in the patient's timezone.
   * Used to enforce one-log-per-day at the DB layer regardless of clock time.
   */
  @Column({ type: 'date', name: 'log_day' })
  log_day: string;

  /** Patient timezone used to compute log_day (preserved for audit). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  timezone: string | null;

  @Column({ type: 'int', nullable: true })
  mood_score: number | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'legacy_source' })
  legacy_source: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'legacy_source_id' })
  legacy_source_id: string | null;

  @CreateDateColumn()
  created_at: Date;

  // ----------------------
  // Relations
  // ----------------------

  @ManyToOne(() => SymptomPlan, (plan) => plan.logs, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'plan_id' })
  plan: SymptomPlan;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recorded_by_user_id' })
  recorded_by: User;

  @OneToMany(() => SymptomLogItem, (item) => item.log, {
    cascade: true,
  })
  items: SymptomLogItem[];
}
