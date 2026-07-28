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

  @Column()
  name: string;

  @Column({ nullable: true })
  medical_code: string;

  @Column({ nullable: true })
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
