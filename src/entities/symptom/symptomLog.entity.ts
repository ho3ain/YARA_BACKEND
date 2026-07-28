import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  Index,
} from 'typeorm';
import { SymptomPlan } from './symptomPlan.entity';
import { SymptomLogItem } from './symptomLogItem.entity';

@Entity('symptom_logs')
@Index(['profile_id', 'logged_at'])
export class SymptomLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  plan_id: string;

  @Column()
  profile_id: string;

  @Column({ type: 'timestamp' })
  logged_at: Date;

  @Column({ type: 'int', nullable: true })
  mood_score: number;

  @Column({ type: 'text', nullable: true })
  note: string;

  @ManyToOne(() => SymptomPlan, (plan) => plan.logs, {
    onDelete: 'CASCADE',
  })
  plan: SymptomPlan;

  @OneToMany(() => SymptomLogItem, (item) => item.log, {
    cascade: true,
  })
  items: SymptomLogItem[];

  @CreateDateColumn()
  created_at: Date;
}
