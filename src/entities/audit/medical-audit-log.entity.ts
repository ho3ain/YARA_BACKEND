import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity({ schema: 'audit', name: 'medical_audit_log' })
export class MedicalAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'varchar', length: 100 })
  entity_type: string;

  @Index()
  @Column('uuid')
  entity_id: string;

  @Column({ type: 'varchar', length: 100 })
  action: string;

  @Index()
  @Column('uuid')
  performed_by: string;

  @Column({ type: 'jsonb', nullable: true })
  payload?: any;

  @CreateDateColumn()
  created_at: Date;
}
