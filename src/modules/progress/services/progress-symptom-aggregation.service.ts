import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ProgressChart,
  ProgressDomainResult,
  ProgressEvent,
  ProgressField,
  ProgressLabeledValue,
  ResolvedRange,
} from '../utils/progress.types';
import { moodTone, severityTone } from '../utils/progress-labels.util';
import {
  groupEventsByDayKeys,
  roundTo,
  toMonthInfos,
} from '../utils/day-bucket.util';
import { toLocalDayKey, toLocalTime } from '../utils/timezone.util';
import { allDayKeys } from '../utils/day-keys.util';

export const SYMPTOM_SECTIONS = {
  MOOD_TREND: 'symptom_mood_trend',
  SEVERITY_DISTRIBUTION: 'symptom_severity_distribution',
} as const;

export const SYMPTOM_SECTION_IDS: string[] = Object.values(SYMPTOM_SECTIONS);

export interface SymptomRow {
  log_id: string;
  patient_id: string;
  logged_at: Date | string;
  log_day: string | null;
  timezone: string | null;
  mood_score: number | null;
  note: string | null;
  symptom_id: string | null;
  symptom_name: string | null;
  severity: number | null;
}

/**
 * ProgressSymptomAggregationService — Symptoms & Mood tab read model.
 *
 * `SymptomLog` already stores `log_day` (the canonical day bucket computed in
 * the patient's timezone). We reuse it when present and only fall back to
 * converting `logged_at` ourselves — that keeps the dashboard's day grouping
 * identical to the constraint the write path enforces.
 */
@Injectable()
export class ProgressSymptomAggregationService {
  private readonly logger = new Logger(ProgressSymptomAggregationService.name);

  constructor(
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,
  ) {}

  sections(): string[] {
    return [...SYMPTOM_SECTION_IDS];
  }

  async fetchRows(
    patient: Patient,
    range: { from: Date; to: Date },
  ): Promise<SymptomRow[]> {
    try {
      return await this.logRepo
        .createQueryBuilder('log')
        .leftJoin('log.items', 'item')
        .leftJoin('item.symptom', 'symptom')
        .where('log.patient_id = :patientId', { patientId: patient.patient_id })
        .andWhere('log.logged_at BETWEEN :from AND :to', {
          from: range.from,
          to: range.to,
        })
        .select([
          'log.log_id AS log_id',
          'log.patient_id AS patient_id',
          'log.logged_at AS logged_at',
          'log.log_day AS log_day',
          'log.timezone AS timezone',
          'log.mood_score AS mood_score',
          'log.note AS note',
          'symptom.symptom_id AS symptom_id',
          'symptom.name AS symptom_name',
          'item.severity AS severity',
        ])
        .orderBy('log.logged_at', 'DESC')
        .limit(3000)
        .getRawMany<SymptomRow>();
      // NOTE: one row per log item; a log without items yields a single row
      // with null symptom fields — handled by `toEvents` (one event per log).
    } catch (error) {
      this.logger.warn(
        `symptom aggregation skipped: ${(error as Error).message}`,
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
    const events = this.toEvents(rows, timezone);

    return {
      days: groupEventsByDayKeys(events, allDayKeys(range), {
        limitPerDay,
      }),
      charts: buildSymptomCharts(rows, range, timezone),
      months: toMonthInfos(
        [{ tab: 'symptoms', timestamps: rows.map((row) => row.logged_at) }],
        timezone,
      ),
      event_count: events.length,
    };
  }

  private toEvents(rows: SymptomRow[], timezone: string): ProgressEvent[] {
    const byLog = new Map<string, SymptomRow[]>();
    for (const row of rows) {
      const list = byLog.get(row.log_id);
      if (list) list.push(row);
      else byLog.set(row.log_id, [row]);
    }

    const events: ProgressEvent[] = [];
    for (const group of byLog.values()) {
      const head = group[0];
      const at = new Date(head.logged_at);
      const fields: ProgressField[] = [];

      const items = group.filter((row) => row.symptom_name);
      if (items.length) {
        const recordedSeverities = items
          .map((row) => row.severity)
          .filter((severity): severity is number => severity !== null)
          .map(Number);
        fields.push({
          key: 'symptoms',
          label: items.length === 1 ? 'علامت' : 'علائم',
          value: items
            .map((row) =>
              row.severity === null
                ? `${row.symptom_name}`
                : `${row.symptom_name} (${row.severity}/10)`,
            )
            .join('، '),
          tone: recordedSeverities.length
            ? severityTone(Math.max(...recordedSeverities))
            : 'neutral',
        });
      }

      if (head.mood_score != null) {
        const mood = Number(head.mood_score);
        fields.push({
          key: 'mood',
          label: 'حال',
          value: `${mood}/10`,
          tone: moodTone(mood),
        });
      }

      const recordedTime = toLocalTime(at, timezone);
      events.push({
        id: head.log_id,
        tab: 'symptoms',
        kind:
          items.length || head.mood_score === null ? 'symptom_log' : 'mood_log',
        title: items.length
          ? items.length === 1
            ? (items[0].symptom_name as string)
            : `${items.length} علامت`
          : head.mood_score === null
            ? 'ثبت وضعیت'
            : 'ثبت حال روزانه',
        at: at.toISOString(),
        day_key: dayKeyOf(head, timezone),
        time: recordedTime,
        recorded_at: at.toISOString(),
        recorded_time: recordedTime,
        primary_value: fields.length
          ? fields.map((field) => field.value).join(' · ')
          : null,
        fields,
        note: head.note ?? null,
      });
    }

    return events.sort((a, b) => (a.at < b.at ? 1 : -1));
  }
}

/** Prefer the stored canonical day bucket; otherwise convert in the zone. */
export function dayKeyOf(
  row: { log_day: string | null; logged_at: Date | string },
  timezone: string,
): string {
  if (row.log_day && /^\d{4}-\d{2}-\d{2}$/.test(row.log_day))
    return row.log_day;
  return toLocalDayKey(row.logged_at, timezone);
}

export function buildSymptomCharts(
  rows: SymptomRow[],
  range: ResolvedRange,
  timezone: string,
): ProgressChart[] {
  const dayKeys = allDayKeys(range);

  // ---- mood trend (one mood per day; average when several logs exist) ----
  const moodByDay = new Map<string, number[]>();
  const byLog = new Map<string, SymptomRow>();
  for (const row of rows) {
    if (!byLog.has(row.log_id)) byLog.set(row.log_id, row);
  }
  for (const log of byLog.values()) {
    if (log.mood_score == null) continue;
    const dayKey = dayKeyOf(log, timezone);
    const list = moodByDay.get(dayKey);
    if (list) list.push(Number(log.mood_score));
    else moodByDay.set(dayKey, [Number(log.mood_score)]);
  }
  const moodDaily = new Map<string, number>();
  for (const [dayKey, values] of moodByDay) {
    moodDaily.set(
      dayKey,
      roundTo(values.reduce((a, b) => a + b, 0) / values.length, 1),
    );
  }
  const moodValues = [...moodDaily.values()];
  const moodAvg = moodValues.length
    ? roundTo(moodValues.reduce((a, b) => a + b, 0) / moodValues.length, 1)
    : null;

  const moodChart: ProgressChart = {
    id: SYMPTOM_SECTIONS.MOOD_TREND,
    section_id: SYMPTOM_SECTIONS.MOOD_TREND,
    title: 'روند حال (Mood)',
    subtitle: `${byLog.size} ثبت در ${range.days} روز`,
    type: 'line',
    summary: {
      label: 'میانگین حال',
      value: moodAvg,
      unit: '/۱۰',
      tone: moodAvg == null ? 'neutral' : moodTone(moodAvg),
    },
    axis: { unit: 'از ۱۰', min: 0, max: 10, reference: null },
    series: [
      {
        id: 'mood',
        label: 'حال',
        color_key: 'primary',
        points: dayKeys.map((day_key) => ({
          day_key,
          value: moodDaily.get(day_key) ?? null,
        })),
      },
    ],
    empty: moodDaily.size === 0,
  };

  // ---- severity distribution (per symptom, worst + average) ----
  const perSymptom = new Map<string, { name: string; values: number[] }>();
  for (const row of rows) {
    if (!row.symptom_id || !row.symptom_name || row.severity === null) {
      continue;
    }
    const entry = perSymptom.get(row.symptom_id) ?? {
      name: row.symptom_name,
      values: [],
    };
    entry.values.push(Number(row.severity));
    perSymptom.set(row.symptom_id, entry);
  }

  const values: ProgressLabeledValue[] = [...perSymptom.entries()]
    .map(([id, entry]) => {
      const avg =
        entry.values.reduce((a, b) => a + b, 0) / (entry.values.length || 1);
      return {
        key: id,
        label: `${entry.name} (میانگین ${roundTo(avg, 1)})`,
        value: roundTo(avg, 1),
        tone: severityTone(avg),
      };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  const worst = values.length
    ? Math.max(...values.map((value) => value.value))
    : null;
  const distribution: ProgressChart = {
    id: SYMPTOM_SECTIONS.SEVERITY_DISTRIBUTION,
    section_id: SYMPTOM_SECTIONS.SEVERITY_DISTRIBUTION,
    title: 'شدت علائم',
    subtitle: values.length ? `${values.length} علامت ثبت‌شده` : undefined,
    type: 'distribution',
    summary: {
      label: 'بیشترین شدت',
      value: worst,
      unit: '/۱۰',
      tone: worst == null ? 'neutral' : severityTone(worst),
    },
    axis: { unit: 'از ۱۰', min: 0, max: 10, reference: null },
    values,
    empty: values.length === 0,
  };

  return [moodChart, distribution];
}
