import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity({ schema: 'reminder', name: 'reminder' })
@Index(['next_trigger_at'])
@Index(['entity_type', 'entity_id'])
export class Reminder {
  @PrimaryGeneratedColumn('uuid')
  reminder_id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'varchar', length: 50 })
  entity_type: string;

  @Column({ type: 'uuid' })
  entity_id: string;

  @Column({ type: 'jsonb' })
  schedule_config: Record<string, any>;

  @Column({ type: 'timestamptz' })
  next_trigger_at: Date;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'varchar', default: 'active' })
  status: string;

  @Column({
    type: 'varchar',
    length: 50,
    default: 'UTC',
  })
  timezone: string;

  @Column({ type: 'timestamptz', nullable: true })
  last_triggered_at: Date;

  @Column({ type: 'int', default: 0 })
  execution_count: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
