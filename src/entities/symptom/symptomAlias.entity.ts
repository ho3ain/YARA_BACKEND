import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  Index,
} from 'typeorm';
import { Symptom } from './symptom.entity';

@Entity('symptom_aliases')
@Index(['alias'], { unique: true })
export class SymptomAlias {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  alias: string;

  @ManyToOne(() => Symptom, (symptom) => symptom.aliases, {
    onDelete: 'CASCADE',
  })
  symptom: Symptom;
}
