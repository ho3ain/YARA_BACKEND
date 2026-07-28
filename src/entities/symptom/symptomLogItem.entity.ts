import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  Index,
} from 'typeorm';
import { SymptomLog } from './symptomLog.entity';
import { Symptom } from './symptom.entity';

@Entity('symptom_log_items')
@Index(['log_id', 'symptom_id'], { unique: true })
export class SymptomLogItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  log_id: string;

  @Column()
  symptom_id: string;

  @Column({ type: 'int' })
  severity: number; // 0 - 10

  @ManyToOne(() => SymptomLog, (log) => log.items, {
    onDelete: 'CASCADE',
  })
  log: SymptomLog;

  @ManyToOne(() => Symptom)
  symptom: Symptom;
}
