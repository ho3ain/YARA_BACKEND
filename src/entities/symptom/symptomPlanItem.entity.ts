import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  Index,
  Check,
  JoinColumn,
} from 'typeorm';
import { SymptomPlan } from './symptomPlan.entity';
import { Symptom } from './symptom.entity';

@Entity({ schema: 'symptom', name: 'symptom_plan_items' })
@Index(['plan_id', 'symptom_id'], { unique: true })
@Check(
  'CHK_symptom_plan_item_baseline_range',
  '"baseline" IS NULL OR ("baseline" >= 0 AND "baseline" <= 10)',
)
export class SymptomPlanItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'plan_id' })
  plan_id: string;

  @Column({ type: 'uuid', name: 'symptom_id' })
  symptom_id: string;

  /** Canonical baseline 0..10 (nullable). */
  @Column({ type: 'int', nullable: true })
  baseline: number | null;

  @ManyToOne(() => SymptomPlan, (plan) => plan.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'plan_id' })
  plan: SymptomPlan;

  @ManyToOne(() => Symptom, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'symptom_id' })
  symptom: Symptom;
}
