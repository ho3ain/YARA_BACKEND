import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';
import { ActivityLogStatus } from '../../activities/enums/activity-log-status.enum';
import { ProgressFieldTone } from './progress.types';
import { dayKeyToJalali, JALALI_MONTH_NAMES } from './jalali.util';

/**
 * User-facing labels owned by the backend.
 *
 * Rationale: the app, the PDF export and any future consumer must show the
 * same words for the same status codes, and Persian copy cannot be derived
 * client-side from an enum name. Keep these maps total — an unmapped code
 * falls back to the raw value instead of rendering "undefined".
 */
export const ADHERENCE_LABELS: Record<
  AdherenceStatus,
  { label: string; tone: ProgressFieldTone }
> = {
  [AdherenceStatus.TAKEN]: { label: 'مصرف شد', tone: 'positive' },
  [AdherenceStatus.LATE]: { label: 'با تأخیر مصرف شد', tone: 'warning' },
  [AdherenceStatus.MISSED]: { label: 'فراموش شد', tone: 'danger' },
  [AdherenceStatus.SKIPPED]: { label: 'رد شد', tone: 'neutral' },
  [AdherenceStatus.PENDING]: { label: 'در انتظار', tone: 'info' },
};

export const ACTIVITY_LABELS: Record<
  ActivityLogStatus,
  { label: string; tone: ProgressFieldTone }
> = {
  [ActivityLogStatus.DONE]: { label: 'انجام شد', tone: 'positive' },
  [ActivityLogStatus.SKIPPED]: { label: 'رد شد', tone: 'neutral' },
  [ActivityLogStatus.MISSED]: { label: 'انجام نشد', tone: 'danger' },
};

export function adherenceLabel(status: string): {
  label: string;
  tone: ProgressFieldTone;
} {
  const key = String(status ?? '')
    .trim()
    .toLowerCase() as AdherenceStatus;
  return (
    ADHERENCE_LABELS[key] ?? {
      label: String(status ?? '—'),
      tone: 'neutral',
    }
  );
}

export function activityLabel(status: string): {
  label: string;
  tone: ProgressFieldTone;
} {
  const key = String(status ?? '')
    .trim()
    .toLowerCase() as ActivityLogStatus;
  return (
    ACTIVITY_LABELS[key] ?? {
      label: String(status ?? '—'),
      tone: 'neutral',
    }
  );
}

/** Severity band for symptoms (canonical 0..10 scale). */
export function severityTone(severity: number): ProgressFieldTone {
  if (severity >= 7) return 'danger';
  if (severity >= 4) return 'warning';
  return 'positive';
}

export function moodTone(mood: number): ProgressFieldTone {
  if (mood >= 7) return 'positive';
  if (mood >= 4) return 'warning';
  return 'danger';
}

/** Human «1 ساعت و 20 دقیقه» from minutes, with a safe fallback for null/NaN. */
export function formatDurationMinutes(
  value: number | null | undefined,
): string | null {
  if (value == null || Number.isNaN(value)) return null;
  const total = Math.round(value);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours && minutes) return `${hours} ساعت و ${minutes} دقیقه`;
  if (hours) return `${hours} ساعت`;
  return `${minutes} دقیقه`;
}

/**
 * Display strings derived from a subject-local day key (`YYYY-MM-DD`).
 *
 * The app renders these instead of doing its own calendar math: the same
 * function is what the PDF export prints, so a card and its exported report
 * can never disagree about which day an event belongs to.
 */
export function formatJalaliDayKey(dayKey: string): string {
  const { jy, jm, jd } = dayKeyToJalali(dayKey);
  return `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
}

/** Month display name for a `YYYY-MM` gregorian key, e.g. "مرداد 1405". */
export function jalaliMonthName(gregorianMonthKey: string): string {
  const { jy, jm } = dayKeyToJalali(`${gregorianMonthKey}-01`);
  return JALALI_MONTH_NAMES[jm - 1] + ' ' + jy;
}

/**
 * Collapse a sorted run of day keys into a label: one day prints its own
 * date, a run prints "1405/06/09 – 1405/06/15". Used by chart card subtitles,
 * where the raw range is long but the span is what the user cares about.
 */
export function formatJalaliDayRange(
  fromDayKey: string,
  toDayKey: string,
): string {
  const from = formatJalaliDayKey(fromDayKey);
  if (fromDayKey === toDayKey) return from;
  return `${from} – ${formatJalaliDayKey(toDayKey)}`;
}
