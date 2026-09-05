import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { DataExportStatus } from '../data-export-status.enum';

/**
 * One requested export of the caller's own data (EXPORT-001).
 *
 * The row IS the quota: "used" is counted from these rows, so the limit cannot
 * be talked around by a client that lost its local cache, and there is no
 * separate counter to drift out of sync. Failed jobs do not spend the
 * allowance — the status is kept so the client can tell the user why.
 *
 * `recipient_email` is stored because the payload is mailed, never written to a
 * file the server keeps: the CSV is generated on demand, attached, discarded.
 */
@Entity({ schema: 'auth', name: 'data_export_jobs' })
@Index(['user_id', 'created_at'])
@Index(['principal_id', 'created_at'])
export class DataExportJob {
  @PrimaryColumn({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  export_id: string;

  @Column({ type: 'uuid', nullable: true, name: 'user_id' })
  user_id: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'principal_id' })
  principal_id: string | null;

  @Column({ type: 'varchar', length: 320, name: 'recipient_email' })
  recipient_email: string;

  @Column({ type: 'varchar', length: 16, default: 'csv' })
  format: string;

  @Column({ type: 'varchar', length: 16, default: DataExportStatus.PENDING })
  status: DataExportStatus;

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'error_code' })
  error_code: string | null;

  @Column({ type: 'int', nullable: true, name: 'row_count' })
  row_count: number | null;

  @Column({ type: 'varchar', length: 45, nullable: true, name: 'request_ip' })
  request_ip: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'completed_at' })
  completed_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user: User | null;
}
