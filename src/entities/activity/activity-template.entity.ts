import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';
import { ActivityMetricType } from '../../modules/activities/enums/activity-metric-type.enum';

@Entity({ schema: 'activity', name: 'activity_templates' })
@Index(['key'], { unique: true })
export class ActivityTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  key: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ type: 'varchar', length: 100 })
  category: string;

  @Column({
    type: 'enum',
    enum: ActivityMetricType,
  })
  metric_type: ActivityMetricType;

  @Column({ type: 'varchar', length: 50, nullable: true })
  default_unit: string | null;

  @Column({ default: true })
  is_system: boolean;
}
