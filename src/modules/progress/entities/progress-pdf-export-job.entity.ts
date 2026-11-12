import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProgressExportStatus } from '../enums/progress-export-status.enum';

/**
 * ProgressPdfExportJob — one generated health report sent to a mailbox.
 *
 * The job row doubles as the double-submit guard: while a job for the same
 * (requested_by, patient, month) is PENDING/RUNNING, a second request reuses
 * it instead of queueing another PDF (enforced by the partial unique index
 * `UQ_progress_export_open_job`, created in the migration).
 *
 * Privacy: we never persist the PDF bytes and never persist a full recipient
 * address — `recipient_mask` keeps the mailbox auditable (first char +
 * domain) without turning this table into a personal-data dump.
 */
@Entity({ schema: 'progress', name: 'pdf_export_jobs' })
@Index('IX_progress_export_patient_month', ['patient_id', 'month_key'])
@Index('IX_progress_export_status_created', ['status', 'created_at'])
// Double-submit guard at the database level: one *open* job per requester +
// subject + month. The service pre-checks for a friendly message, but only the
// unique index closes the race between two taps.
@Index(
  'UQ_progress_export_open_job',
  ['requested_by', 'patient_id', 'month_key'],
  {
    unique: true,
    where: `"status" IN ('pending', 'running')`,
  },
)
export class ProgressPdfExportJob {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'requested_by' })
  requested_by: string;

  @Column({ type: 'uuid', name: 'patient_id' })
  patient_id: string;

  /** Gregorian YYYY-MM key of the exported period (canonical for querying). */
  @Column({ type: 'varchar', length: 7, name: 'month_key' })
  month_key: string;

  /** Jalali period label shown to the user, e.g. "مرداد ۱۴۰۵". */
  @Column({ type: 'varchar', length: 40, nullable: true, name: 'period_label' })
  period_label: string | null;

  @Column({ type: 'varchar', length: 320, name: 'recipient_mask' })
  recipient_mask: string;

  @Column({ type: 'varchar', length: 100, name: 'timezone' })
  timezone: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: ProgressExportStatus;

  /** Provider message id (SMTP) — never credentials. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  provider_message_id: string | null;

  @Column({ type: 'int', nullable: true, name: 'pdf_bytes' })
  pdf_bytes: number | null;

  @Column({ type: 'int', nullable: true })
  event_count: number | null;

  @Column({ type: 'text', nullable: true })
  error_message: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'sent_at' })
  sent_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updated_at: Date;
}
