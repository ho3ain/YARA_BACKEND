import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity({ schema: 'activity', name: 'activity_daily_stats' })
@Index(['activity_plan_id', 'date'], { unique: true })
export class ActivityDailyStats {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  activity_plan_id: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'decimal', precision: 14, scale: 4, default: 0 })
  total_value: number;

  @Column({ type: 'int', default: 0 })
  completion_count: number;

  @Column({ type: 'boolean', default: false })
  completed: boolean;
}
