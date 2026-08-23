import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ActivityLogStatus } from '../../modules/activities/enums/activity-log-status.enum';
import { User } from '../auth/user.entity';
import { Patient } from '../user-profiles/patient.entity';
import { ActivityPlan } from './activity-plan.entity';
import { ActivityTemplate } from './activity-template.entity';

@Entity({ schema: 'activity', name: 'activity_logs' })
@Index(['patient_id', 'logged_at'])
@Index(['activity_plan_id'])
@Index(['profile_id'])
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid', nullable: true }) activity_plan_id: string | null;
  @Column({ type: 'uuid', nullable: true }) patient_id: string | null;
  @Column({ type: 'uuid', nullable: true }) recorded_by_user_id: string | null;
  /** @deprecated */ @Column({ type: 'uuid', nullable: true }) profile_id:
    string | null;
  @Column({ type: 'uuid', nullable: true }) template_id: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 4, nullable: true }) value:
    number | null;
  @Column({ type: 'varchar', length: 50, nullable: true }) unit: string | null;
  @Column({
    type: 'enum',
    enum: ActivityLogStatus,
    default: ActivityLogStatus.DONE,
  })
  status: ActivityLogStatus;
  @Column({ type: 'timestamptz', default: () => 'now()' }) logged_at: Date;

  @ManyToOne(() => ActivityPlan, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'activity_plan_id' })
  activity_plan: ActivityPlan | null;
  @ManyToOne(() => Patient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'patient_id' })
  patient: Patient | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recorded_by_user_id' })
  recorded_by: User | null;
  @ManyToOne(() => ActivityTemplate, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'template_id' })
  template: ActivityTemplate | null;
}
