import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Reminder } from '../reminder/reminder.entity';
import { ActivityPlan } from './activity-plan.entity';

@Entity({ schema: 'activity', name: 'activity_reminder_links' })
@Index('UQ_activity_reminder_link_plan', ['activity_plan_id'], { unique: true })
@Index(['reminder_id'])
export class ActivityReminderLink {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) activity_plan_id: string;
  @Column({ type: 'uuid' }) reminder_id: string;
  @ManyToOne(() => ActivityPlan, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'activity_plan_id' })
  activity_plan: ActivityPlan;
  @ManyToOne(() => Reminder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reminder_id' })
  reminder: Reminder;
}
