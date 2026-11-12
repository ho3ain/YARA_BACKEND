import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
} from 'typeorm';
import { Symptom } from './symptom.entity';

@Entity('symptom_categories')
export class SymptomCategory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  name: string;

  @Column({ nullable: true })
  description: string;

  @OneToMany(() => Symptom, (symptom) => symptom.category)
  symptoms: Symptom[];

  @CreateDateColumn()
  created_at: Date;
}
