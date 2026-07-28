import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity({ schema: 'activity', name: 'activity_reminder_links' })
@Index(['activity_plan_id'])
export class ActivityReminderLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  activity_plan_id: string;

  @Column({ type: 'uuid' })
  reminder_id: string;
}
