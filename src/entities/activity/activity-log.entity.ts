import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';
import { ActivityLogStatus } from '../../modules/activities/enums/activity-log-status.enum';

@Entity({ schema: 'activity', name: 'activity_logs' })
@Index(['activity_plan_id'])
@Index(['profile_id'])
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  activity_plan_id: string;

  @Column({ type: 'uuid' })
  profile_id: string;

  @Column({ type: 'decimal', precision: 14, scale: 4, nullable: true })
  value: number | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  unit: string | null;

  @Column({
    type: 'enum',
    enum: ActivityLogStatus,
    default: ActivityLogStatus.DONE,
  })
  status: ActivityLogStatus;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  logged_at: Date;
}
