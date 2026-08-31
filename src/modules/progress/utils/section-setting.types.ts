import { ProgressTimeRange } from '../enums/progress-time-range.enum';

/**
 * Per-card layout override, persisted in `progress.view_configs`.
 *
 * It lives in its own module because both the TypeORM entity (jsonb column
 * shape) and the service (validated shape) must agree on exactly one type: the
 * entity column and the API payload were drifting apart otherwise.
 *
 * `from`/`to` are subject-local day keys (`YYYY-MM-DD`) and only meaningful
 * when `range === 'custom'`; `null` clears a previously stored custom window.
 */
export interface ProgressSectionSetting {
  hidden: boolean;
  range: ProgressTimeRange;
  from?: string | null;
  to?: string | null;
}
