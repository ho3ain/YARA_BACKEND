import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ReminderOccurrence } from '../reminder/reminder-occurrence.entity';
import { Reminder } from '../reminder/reminder.entity';
import { Patient } from '../user-profiles/patient.entity';
import { ActivityPlan } from './activity-plan.entity';

@Entity({ schema: 'activity', name: 'reminder_interactions' })
@Index(['reminder_id'])
@Index(['reminder_occurrence_id'])
@Index(['activity_plan_id'])
export class ReminderInteraction {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) reminder_id: string;
  @Column({ type: 'uuid', nullable: true }) reminder_occurrence_id:
    string | null;
  @Column({ type: 'uuid' }) activity_plan_id: string;
  @Column({ type: 'uuid', nullable: true }) patient_id: string | null;
  /** @deprecated */ @Column({ type: 'uuid', nullable: true }) profile_id:
    string | null;
  @Column({ type: 'timestamptz' }) scheduled_at: Date;
  @Column({ type: 'timestamptz', nullable: true }) responded_at: Date | null;
  @Column({ default: false }) completed: boolean;
  @Column({ default: false }) ignored: boolean;

  @ManyToOne(() => Reminder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder;
  @ManyToOne(() => ReminderOccurrence, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'reminder_occurrence_id' })
  reminder_occurrence: ReminderOccurrence | null;
  @ManyToOne(() => ActivityPlan, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'activity_plan_id' })
  activity_plan: ActivityPlan;
  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;
}
