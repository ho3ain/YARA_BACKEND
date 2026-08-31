/** How a tab's data is presented. Persisted per user+patient+tab. */
export enum ProgressViewMode {
  LIST = 'list',
  CHARTS = 'charts',
}

export function normalizeProgressViewMode(value: unknown): ProgressViewMode | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized === ProgressViewMode.LIST ||
    normalized === ProgressViewMode.CHARTS
    ? (normalized as ProgressViewMode)
    : null;
}
