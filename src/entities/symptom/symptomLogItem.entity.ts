import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  Index,
  Check,
  JoinColumn,
} from 'typeorm';
import { SymptomLog } from './symptomLog.entity';
import { Symptom } from './symptom.entity';

@Entity({ schema: 'symptom', name: 'symptom_log_items' })
@Index(['log_id', 'symptom_id'], { unique: true })
@Check(
  'CHK_symptom_log_item_severity_range',
  '"severity" >= 0 AND "severity" <= 10',
)
export class SymptomLogItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'log_id' })
  log_id: string;

  @Column({ type: 'uuid', name: 'symptom_id' })
  symptom_id: string;

  /** Canonical severity 0..10. */
  @Column({ type: 'int' })
  severity: number;

  @ManyToOne(() => SymptomLog, (log) => log.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'log_id' })
  log: SymptomLog;

  @ManyToOne(() => Symptom, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'symptom_id' })
  symptom: Symptom;
}
