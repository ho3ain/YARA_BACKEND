import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  Index,
} from 'typeorm';
import { SymptomPlan } from './symptomPlan.entity';
import { Symptom } from './symptom.entity';

@Entity('symptom_plan_items')
@Index(['plan_id', 'symptom_id'], { unique: true })
export class SymptomPlanItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  plan_id: string;

  @Column()
  symptom_id: string;

  @Column({ type: 'int', nullable: true })
  baseline: number;

  @ManyToOne(() => SymptomPlan, (plan) => plan.items, {
    onDelete: 'CASCADE',
  })
  plan: SymptomPlan;

  @ManyToOne(() => Symptom)
  symptom: Symptom;
}
