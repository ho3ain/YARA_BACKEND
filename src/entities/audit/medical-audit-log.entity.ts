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

  /**
   * OPS-033 (nullable, additive): operational context for the audit center.
   * Older rows simply carry NULL here — the center renders them unchanged.
   */
  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organization_id: string | null;

  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'correlation_id',
  })
  correlation_id: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  result: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn()
  created_at: Date;
}
