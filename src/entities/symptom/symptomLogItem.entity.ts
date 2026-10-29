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

  /**
   * Legacy canonical severity 0..10 when a client explicitly recorded it.
   * Null means severity was not recorded; it is never a zero severity.
   */
  @Column({ type: 'int', nullable: true })
  severity: number | null;

  @ManyToOne(() => SymptomLog, (log) => log.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'log_id' })
  log: SymptomLog;

  @ManyToOne(() => Symptom, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'symptom_id' })
  symptom: Symptom;
}
