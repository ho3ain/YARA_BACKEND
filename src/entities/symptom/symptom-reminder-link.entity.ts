import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Reminder } from '../reminder/reminder.entity';
import { SymptomPlan } from './symptomPlan.entity';

/**
 * Canonical 1:1 link between a SymptomPlan and its canonical Reminder.
 * Mirrors ActivityReminderLink so that Symptom/Mood uses the same
 * ReminderCore integration pattern.
 */
@Entity({ schema: 'symptom', name: 'symptom_reminder_links' })
@Unique('UQ_symptom_reminder_link_plan', ['plan_id'])
@Index(['reminder_id'])
export class SymptomReminderLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'plan_id' })
  plan_id: string;

  @Column({ type: 'uuid', name: 'reminder_id' })
  reminder_id: string;

  @ManyToOne(() => SymptomPlan, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'plan_id' })
  plan: SymptomPlan;

  @ManyToOne(() => Reminder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder;
}
