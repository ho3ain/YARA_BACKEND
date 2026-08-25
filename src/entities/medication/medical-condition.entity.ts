import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ schema: 'medication', name: 'medical_conditions' })
@Index(['name'])
export class MedicalCondition {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  condition_id: string;

  @Column({ type: 'varchar', length: 255, name: 'name' })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true, name: 'category' })
  category: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
