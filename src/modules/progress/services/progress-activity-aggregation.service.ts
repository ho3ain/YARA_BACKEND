import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityMetricType } from '../../activities/enums/activity-metric-type.enum';
import { ActivityLogStatus } from '../../activities/enums/activity-log-status.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ProgressChart,
  ProgressDomainResult,
  ProgressEvent,
  ProgressField,
  ResolvedRange,
} from '../utils/progress.types';
import {
  activityLabel,
  formatDurationMinutes,
} from '../utils/progress-labels.util';
import {
  groupEventsByDayKeys,
  roundTo,
  toMonthInfos,
} from '../utils/day-bucket.util';
import { toLocalDayKey, toLocalTime } from '../utils/timezone.util';
import { allDayKeys } from '../utils/day-keys.util';

export const ACTIVITY_SECTIONS = {
  DAILY_TREND: 'activity_daily_trend',
} as const;

export const ACTIVITY_SECTION_IDS: string[] = Object.values(ACTIVITY_SECTIONS);

export interface ActivityRow {
  log_id: string;
  plan_id: string | null;
  name: string | null;
  category: string | null;
  metric_type: ActivityMetricType | string | null;
  value: number | null;
  unit: string | null;
  status: string;
  logged_at: Date | string;
}

/**
 * ProgressActivityAggregationService — Activities tab read model.
 *
 * The bar chart is chosen over a line because an activity log is a discrete
 * daily act (you either ran 30 minutes today or you did not), and the daily
 * total — not the slope between points — is the decision-relevant number.
 */
@Injectable()
export class ProgressActivityAggregationService {
  private readonly logger = new Logger(ProgressActivityAggregationService.name);

  constructor(
    @InjectRepository(ActivityLog)
    private readonly logRepo: Repository<ActivityLog>,
  ) {}

  sections(): string[] {
    return [...ACTIVITY_SECTION_IDS];
  }

  async fetchRows(
    patient: Patient,
    range: { from: Date; to: Date },
  ): Promise<ActivityRow[]> {
    try {
      return await this.logRepo
        .createQueryBuilder('log')
        .leftJoin('log.template', 'template')
        .leftJoin('log.activity_plan', 'plan')
        .where('log.patient_id = :patientId', { patientId: patient.patient_id })
        .andWhere('log.logged_at BETWEEN :from AND :to', {
          from: range.from,
          to: range.to,
        })
        .select([
          'log.id AS log_id',
          'log.activity_plan_id AS plan_id',
          "COALESCE(NULLIF(template.name, ''), NULLIF(plan.custom_name, ''), NULLIF(template.category, ''), 'فعالیت') AS name",
          'template.category AS category',
          'template.metric_type AS metric_type',
          'log.value AS value',
          'log.unit AS unit',
          'log.status AS status',
          'log.logged_at AS logged_at',
        ])
        .orderBy('log.logged_at', 'DESC')
        .limit(2000)
        .getRawMany<ActivityRow>();
    } catch (error) {
      this.logger.warn(
        `activity aggregation skipped: ${(error as Error).message}`,
      );
      return [];
    }
  }

  async aggregate(
    patient: Patient,
    range: ResolvedRange,
    limitPerDay = 50,
  ): Promise<ProgressDomainResult> {
    const rows = await this.fetchRows(patient, {
      from: range.from,
      to: range.to,
    });
    const timezone = patient.timezone;
    const events = rows.map((row) => this.toEvent(row, timezone));

    return {
      days: groupEventsByDayKeys(events, allDayKeys(range), {
        limitPerDay,
      }),
      charts: buildActivityCharts(rows, range, timezone),
      months: toMonthInfos(
        [{ tab: 'activities', timestamps: rows.map((row) => row.logged_at) }],
        timezone,
      ),
      event_count: events.length,
    };
  }

  private toEvent(row: ActivityRow, timezone: string): ProgressEvent {
    const { label, tone } = activityLabel(row.status);
    const at = new Date(row.logged_at);
    const fields: ProgressField[] = [];
    const value = row.value == null ? null : Number(row.value);

    let primaryValue: string | null = null;
    if (value != null && !Number.isNaN(value)) {
      const formatted = formatActivityValue(value, row.metric_type, row.unit);
      primaryValue = formatted;
      fields.push({
        key: 'amount',
        label: amountLabel(row.metric_type),
        value: formatted,
        tone: 'neutral',
      });
    }

    const recordedTime = toLocalTime(at, timezone);
    return {
      id: row.log_id,
      tab: 'activities',
      kind: 'activity_log',
      title: row.name || 'فعالیت',
      at: at.toISOString(),
      day_key: toLocalDayKey(at, timezone),
      time: recordedTime,
      recorded_at: at.toISOString(),
      recorded_time: recordedTime,
      primary_value: primaryValue ?? label,
      status: { code: String(row.status).toLowerCase(), label, tone },
      fields,
    };
  }
}

export function amountLabel(metricType: unknown): string {
  switch (String(metricType)) {
    case String(ActivityMetricType.DURATION):
      return 'مدت';
    case String(ActivityMetricType.DISTANCE):
      return 'مسافت';
    case String(ActivityMetricType.STEPS):
      return 'گام';
    case String(ActivityMetricType.VOLUME):
      return 'حجم';
    case String(ActivityMetricType.COUNT):
      return 'تعداد';
    case String(ActivityMetricType.QUANTITY):
      return 'مقدار';
    default:
      return 'مقدار';
  }
}

const HOUR_DURATION_UNITS = new Set([
  'ساعت',
  'h',
  'hr',
  'hrs',
  'hour',
  'hours',
]);

const SECOND_DURATION_UNITS = new Set([
  'ثانیه',
  's',
  'sec',
  'secs',
  'second',
  'seconds',
]);

/**
 * Activity templates may store a duration in hours (for example CPAP,
 * BiPAP, or oxygen therapy). The daily chart has a single minute axis, so
 * convert only at this aggregation boundary and leave the stored event
 * value/unit untouched. Unknown or minute units retain the historical
 * minutes interpretation.
 */
export function activityDurationMinutes(
  value: number,
  unit: string | null,
): number {
  if (!Number.isFinite(value)) return 0;

  const normalizedUnit = (unit ?? '').trim().toLowerCase();
  if (HOUR_DURATION_UNITS.has(normalizedUnit)) return value * 60;
  if (SECOND_DURATION_UNITS.has(normalizedUnit)) return value / 60;
  return value;
}

export function formatActivityValue(
  value: number,
  metricType: unknown,
  unit: string | null,
): string {
  const metric = String(metricType);
  if (metric === String(ActivityMetricType.DURATION)) {
    // The activity log stores minutes for duration metrics (see the today
    // entry screen); fall back to the stored unit if it says otherwise.
    if (unit && unit.toLowerCase() !== 'min' && unit !== 'دقیقه') {
      return `${roundTo(value, 1)} ${unit}`;
    }
    return formatDurationMinutes(value) ?? `${value} دقیقه`;
  }
  if (metric === String(ActivityMetricType.COMPLETION)) {
    return value >= 1 ? 'انجام شد' : 'ثبت شد';
  }
  const rounded = roundTo(value, 2);
  return unit ? `${rounded} ${unit}` : String(rounded);
}

/** Bucket key used by the daily chart: same metric family → same axis. */
export function buildActivityCharts(
  rows: ActivityRow[],
  range: ResolvedRange,
  timezone: string,
): ProgressChart[] {
  const dayKeys = allDayKeys(range);
  const byDay = new Map<
    string,
    { minutes: number; count: number; done: number }
  >();

  for (const row of rows) {
    const dayKey = toLocalDayKey(row.logged_at, timezone);
    const entry = byDay.get(dayKey) ?? { minutes: 0, count: 0, done: 0 };
    entry.count += 1;
    if (String(row.status).toLowerCase() === String(ActivityLogStatus.DONE))
      entry.done += 1;
    const value = row.value == null ? 0 : Number(row.value);
    if (
      String(row.metric_type) === String(ActivityMetricType.DURATION) &&
      Number.isFinite(value)
    ) {
      entry.minutes += activityDurationMinutes(value, row.unit);
    }
    byDay.set(dayKey, entry);
  }

  const totalMinutes = [...byDay.values()].reduce(
    (sum, day) => sum + day.minutes,
    0,
  );
  const activeDays = byDay.size;
  const doneCount = [...byDay.values()].reduce((sum, day) => sum + day.done, 0);

  const trend: ProgressChart = {
    id: ACTIVITY_SECTIONS.DAILY_TREND,
    section_id: ACTIVITY_SECTIONS.DAILY_TREND,
    title: 'فعالیت روزانه',
    subtitle: `${activeDays} روز فعال در ${range.days} روز`,
    type: 'bar',
    summary: {
      label: 'میانگین روزهای فعال',
      value: activeDays ? roundTo(totalMinutes / activeDays, 0) : null,
      unit: 'دقیقه',
      tone: activeDays ? 'positive' : 'neutral',
    },
    axis: { unit: 'دقیقه', min: 0, max: null, reference: null },
    series: [
      {
        id: 'minutes',
        label: 'دقیقه',
        color_key: 'accent',
        points: dayKeys.map((day_key) => ({
          day_key,
          value: byDay.get(day_key)?.minutes ?? 0,
        })),
      },
      {
        id: 'logs',
        label: 'تعداد ثبت',
        color_key: 'primary',
        points: dayKeys.map((day_key) => ({
          day_key,
          value: byDay.get(day_key)?.count ?? 0,
        })),
      },
    ],
    values: [
      { key: 'done', label: 'انجام شد', value: doneCount, tone: 'positive' },
      {
        key: 'skipped',
        label: 'رد شد',
        value: rows.filter(
          (row) =>
            String(row.status).toLowerCase() ===
            String(ActivityLogStatus.SKIPPED),
        ).length,
        tone: 'neutral',
      },
      {
        key: 'missed',
        label: 'انجام نشد',
        value: rows.filter(
          (row) =>
            String(row.status).toLowerCase() ===
            String(ActivityLogStatus.MISSED),
        ).length,
        tone: 'danger',
      },
    ],
    empty: rows.length === 0,
  };

  return [trend];
}
