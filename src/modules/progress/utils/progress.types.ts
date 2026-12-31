/**
 * Read models produced by the Progress aggregation services.
 *
 * Shape principles:
 *  - the backend owns every timezone-sensitive computation (day key, month
 *    key, period bounds) so the client renders instead of re-deriving;
 *  - `display` blocks are optional so the same payload can serve both the
 *    app (Jalali labels) and a machine consumer;
 *  - charts are described (type + series), never pixel-sized, so the client
 *    picks the right visualization and the PDF reuses the same numbers.
 */

export type ProgressFieldTone =
  'neutral' | 'positive' | 'warning' | 'danger' | 'info';

export interface ProgressField {
  key: string;
  label: string;
  value: string;
  tone?: ProgressFieldTone;
}

export interface ProgressEvent {
  id: string;
  tab: string;
  kind: string;
  title: string;
  /** UTC instant of the recorded action (not the scheduled time). */
  at: string;
  /** Subject-local day key of `at` — the day the action was recorded. */
  day_key: string;
  /** Local "HH:mm" of `at` in the subject timezone. */
  time: string;
  /** UTC instant of the recorded action; mirrors `at` for forward compatibility. */
  recorded_at?: string | null;
  /** Local "HH:mm" of the recorded action; mirrors `time`. */
  recorded_time?: string | null;
  /** Primary displayed quantity (e.g. «2 قرص», «5 دقیقه», «120 / 80 mmHg»). */
  primary_value?: string | null;
  /**
   * Present on medication dose events: lets clients bind a dose to its exact
   * patient medication even when the patient renamed the catalog entry.
   * Never rendered as a user-facing field.
   */
  patient_medication_id?: string | null;
  /** User-selected medication appearance (stable icon/color identifiers). */
  appearance_icon?: string | null;
  appearance_color?: string | null;
  dosage_form?: string | null;
  status?: {
    code: string;
    label: string;
    tone: ProgressFieldTone;
  };
  fields: ProgressField[];
  note?: string | null;
}

export interface ProgressDayGroup {
  day_key: string;
  event_count: number;
  events: ProgressEvent[];
}

export interface ProgressSeriesPoint {
  day_key: string;
  value: number | null;
}

export interface ProgressLabeledValue {
  key: string;
  label: string;
  value: number;
  tone?: ProgressFieldTone;
}

export interface ProgressSeries {
  id: string;
  label: string;
  color_key: 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  points: ProgressSeriesPoint[];
}

export interface ProgressChartAxis {
  unit?: string | null;
  min?: number | null;
  max?: number | null;
  reference?: { label: string; min: number; max: number } | null;
}

export type ProgressChartType =
  'line' | 'stacked_bar' | 'bar' | 'distribution' | 'progress';

export interface ProgressChart {
  id: string;
  section_id: string;
  title: string;
  subtitle?: string;
  type: ProgressChartType;
  summary: {
    label: string;
    value: number | null;
    unit?: string | null;
    tone?: ProgressFieldTone;
  };
  axis?: ProgressChartAxis;
  series?: ProgressSeries[];
  values?: ProgressLabeledValue[];
  empty: boolean;
}

export interface ProgressMonthInfo {
  /** Gregorian YYYY-MM — the stable key used by the export API. */
  month_key: string;
  /** Total events recorded for the subject in that month (all tabs). */
  event_count: number;
  by_tab: Record<string, number>;
  has_data: boolean;
}

export interface ProgressDomainResult {
  days: ProgressDayGroup[];
  charts: ProgressChart[];
  months: ProgressMonthInfo[];
  event_count: number;
}

export interface ResolvedRange {
  from: Date;
  to: Date;
  from_day_key: string;
  to_day_key: string;
  days: number;
  range: string;
  month_key?: string;
}
