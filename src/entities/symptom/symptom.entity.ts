import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  Index,
  CreateDateColumn,
} from 'typeorm';
import { SymptomCategory } from './symptomCategory.entity';
import { SymptomAlias } from './symptomAlias.entity';

@Entity('symptoms')
@Index(['name'], { unique: true })
export class Symptom {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  medical_code: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @ManyToOne(() => SymptomCategory, (category) => category.symptoms)
  category: SymptomCategory;

  @Column({ default: false })
  is_custom: boolean;

  @OneToMany(() => SymptomAlias, (alias) => alias.symptom)
  aliases: SymptomAlias[];

  @CreateDateColumn()
  created_at: Date;
}
