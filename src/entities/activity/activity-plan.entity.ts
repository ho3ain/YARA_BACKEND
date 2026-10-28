import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ActivityFrequencyType } from '../../modules/activities/enums/activity-frequency-type.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { ActivityTemplate } from './activity-template.entity';

@Entity({ schema: 'activity', name: 'activity_plans' })
@Index(['patient_id', 'active'])
@Index(['created_by_user_id'])
@Index(['profile_id'])
export class ActivityPlan {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid', nullable: true }) patient_id: string | null;
  @Column({ type: 'uuid', nullable: true }) created_by_user_id: string | null;
  /** @deprecated legacy Actor */ @Column({ type: 'uuid', nullable: true })
  user_id: string | null;
  /** @deprecated legacy subject */ @Column({ type: 'uuid', nullable: true })
  profile_id: string | null;
  @Column({ type: 'uuid', nullable: true }) template_id: string | null;
  @Column({ type: 'varchar', length: 150, nullable: true }) custom_name:
    string | null;
  @Column({ type: 'enum', enum: ActivityFrequencyType })
  frequency_type: ActivityFrequencyType;
  @Column({ type: 'jsonb', nullable: true }) frequency_config: Record<
    string,
    unknown
  > | null;
  /** First local calendar day on which this plan may generate reminders. */
  @Column({ type: 'date', nullable: true }) start_date: string | null;
  @Column({ default: true }) active: boolean;
  @Column({ type: 'timestamptz', default: () => 'now()' }) created_at: Date;

  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_user_id' })
  created_by: User | null;
  @ManyToOne(() => ActivityTemplate, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'template_id' })
  template: ActivityTemplate | null;
}
