/**
 * Time ranges supported by the Progress dashboard, the chart cards and the
 * PDF export. Ranges are always interpreted in the Health Subject's own
 * timezone (never in UTC and never in the server's local time).
 */
export enum ProgressTimeRange {
  LAST_7_DAYS = 'last_7_days',
  LAST_30_DAYS = 'last_30_days',
  LAST_3_MONTHS = 'last_3_months',
  LAST_6_MONTHS = 'last_6_months',
  LAST_12_MONTHS = 'last_12_months',
  MONTH = 'month',
  CUSTOM = 'custom',
}

export const PROGRESS_TIME_RANGES: ProgressTimeRange[] = [
  ProgressTimeRange.LAST_7_DAYS,
  ProgressTimeRange.LAST_30_DAYS,
  ProgressTimeRange.LAST_3_MONTHS,
  ProgressTimeRange.LAST_6_MONTHS,
  ProgressTimeRange.LAST_12_MONTHS,
  ProgressTimeRange.MONTH,
  ProgressTimeRange.CUSTOM,
];

export function normalizeProgressTimeRange(
  value: unknown,
): ProgressTimeRange | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  const known: string[] = PROGRESS_TIME_RANGES;
  return known.includes(normalized)
    ? (normalized as ProgressTimeRange)
    : null;
}

/** Ranges selectable per chart card (MONTH/CUSTOM are aggregate-level only). */
export const CHART_CARD_RANGES: ProgressTimeRange[] = [
  ProgressTimeRange.LAST_7_DAYS,
  ProgressTimeRange.LAST_30_DAYS,
  ProgressTimeRange.LAST_3_MONTHS,
  ProgressTimeRange.LAST_6_MONTHS,
  ProgressTimeRange.LAST_12_MONTHS,
  ProgressTimeRange.CUSTOM,
];

export function isChartCardRange(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (CHART_CARD_RANGES as string[]).includes(value.trim().toLowerCase())
  );
}
