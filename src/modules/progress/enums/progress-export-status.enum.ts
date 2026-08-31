/**
 * Lifecycle of a PDF export job.
 *
 *   PENDING → RUNNING → SENT
 *                      → FAILED
 *
 * A job stays unique per (requested_by, patient, month) while it is in a
 * non-terminal state — that is what prevents a double submit from queueing
 * two identical PDF jobs.
 */
export enum ProgressExportStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  SENT = 'sent',
  FAILED = 'failed',
}

export const PROGRESS_EXPORT_OPEN_STATUSES: ProgressExportStatus[] = [
  ProgressExportStatus.PENDING,
  ProgressExportStatus.RUNNING,
];

export const PROGRESS_EXPORT_TERMINAL_STATUSES: ProgressExportStatus[] = [
  ProgressExportStatus.SENT,
  ProgressExportStatus.FAILED,
];
