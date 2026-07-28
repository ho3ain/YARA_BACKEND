import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { SymptomPlanItem } from './symptomPlanItem.entity';
import { SymptomLog } from './symptomLog.entity';

export enum SymptomFrequencyType {
  DAILY = 'DAILY',
  EVERY_X_DAYS = 'EVERY_X_DAYS',
  WEEKLY_DAYS = 'WEEKLY_DAYS',
  AS_NEEDED = 'AS_NEEDED',
}

@Entity('symptom_plans')
@Index(['profile_id'])
export class SymptomPlan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  user_id: string;

  @Column()
  profile_id: string;

  @Column({
    type: 'enum',
    enum: SymptomFrequencyType,
  })
  frequency_type: SymptomFrequencyType;

  @Column({ type: 'json', nullable: true })
  frequency_config: any;

  @Column({ default: true })
  active: boolean;

  @Column({ type: 'date' })
  start_date: string;

  @OneToMany(() => SymptomPlanItem, (item) => item.plan, {
    cascade: true,
  })
  items: SymptomPlanItem[];

  @OneToMany(() => SymptomLog, (log) => log.plan)
  logs: SymptomLog[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
