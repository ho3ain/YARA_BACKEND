import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity({ schema: 'activity', name: 'reminder_interactions' })
@Index(['reminder_id'])
@Index(['activity_plan_id'])
export class ReminderInteraction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  reminder_id: string;

  @Column({ type: 'uuid' })
  activity_plan_id: string;

  @Column({ type: 'uuid' })
  profile_id: string;

  @Column({ type: 'timestamptz' })
  scheduled_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  responded_at: Date | null;

  @Column({ default: false })
  completed: boolean;

  @Column({ default: false })
  ignored: boolean;
}
