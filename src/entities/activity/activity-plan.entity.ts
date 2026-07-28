import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';
import { ActivityFrequencyType } from '../../modules/activities/enums/activity-frequency-type.enum';

@Entity({ schema: 'activity', name: 'activity_plans' })
@Index(['user_id'])
@Index(['profile_id'])
export class ActivityPlan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'uuid' })
  profile_id: string;

  @Column({ type: 'uuid', nullable: true })
  template_id: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  custom_name: string | null;

  @Column({
    type: 'enum',
    enum: ActivityFrequencyType,
  })
  frequency_type: ActivityFrequencyType;

  @Column({ type: 'jsonb', nullable: true })
  frequency_config: any;

  @Column({ default: true })
  active: boolean;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  created_at: Date;
}
