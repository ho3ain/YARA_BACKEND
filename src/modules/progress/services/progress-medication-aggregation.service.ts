import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ProgressChart,
  ProgressDomainResult,
  ProgressEvent,
  ProgressField,
  ResolvedRange,
} from '../utils/progress.types';
import { adherenceLabel } from '../utils/progress-labels.util';
import {
  groupEventsByDayKeys,
  roundTo,
  toMonthInfos,
} from '../utils/day-bucket.util';
import { toLocalDayKey, toLocalTime } from '../utils/timezone.util';
import { allDayKeys } from '../utils/day-keys.util';

/** Section ids published by this domain (consumed by view-config + PDF). */
export const MEDICATION_SECTIONS = {
  ADHERENCE_PROGRESS: 'medication_adherence_progress',
  DAILY_STATUS: 'medication_daily_status',
} as const;

export const MEDICATION_SECTION_IDS: string[] =
  Object.values(MEDICATION_SECTIONS);

/** Raw adherence row, shaped by the query below (relations already joined). */
export interface MedicationDoseRow {
  adherence_id: string;
  patient_medication_id: string;
  medication_name: string | null;
  custom_name: string | null;
  quantity_per_dose: string | null;
  scheduled_times: string[] | null;
  expected_at: Date | string;
  taken_at: Date | string | null;
  status: AdherenceStatus;
}

type ProgressSeriesColor = NonNullable<
  ProgressChart['series']
>[number]['color_key'];
type ProgressSeriesColorPoint = NonNullable<ProgressChart['series']>[number];

export interface MedicationSummary {
  total: number;
  taken: number;
  late: number;
  missed: number;
  skipped: number;
  pending: number;
  /** taken+late over the doses that were due (i.e. excluding pending). */
  adherence_percent: number | null;
  best_day: { day_key: string; taken: number } | null;
  per_day: Array<{
    day_key: string;
    taken: number;
    late: number;
    missed: number;
    skipped: number;
    pending: number;
  }>;
}

/**
 * ProgressMedicationAggregationService — adherence read model for the
 * Medications tab.
 *
 * Data source choice: `medication.medication_adherence` (the canonical
 * "expected dose + outcome" projection) rather than
 * `medication_intake_logs`, because the wizard writes an adherence row for
 * every expected occurrence, so PENDING and MISSED doses exist there and not
 * in the intake log. A "consumed late" event is therefore derivable, and the
 * adherence percentage matches what `MedicationAdherenceAnalyticsService`
 * computes for the detail screen.
 *
 * All day keys are computed in `patient.timezone` — never UTC.
 */
@Injectable()
export class ProgressMedicationAggregationService {
  private readonly logger = new Logger(
    ProgressMedicationAggregationService.name,
  );

  constructor(
    @InjectRepository(MedicationAdherence)
    private readonly adherenceRepo: Repository<MedicationAdherence>,
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
    /**
     * `medication.patient_medications` is RLS-protected, so the dose read must
     * carry the request actor. Absent only when a unit test constructs this
     * class directly.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  sections(): string[] {
    return [...MEDICATION_SECTION_IDS];
  }

  /**
   * Fetch the dose rows for a window. `range` is required so a caller cannot
   * accidentally stream the entire history into a chart.
   */
  async fetchDoses(
    patient: Patient,
    range: { from: Date; to: Date },
  ): Promise<MedicationDoseRow[]> {
    const buildQuery = (repo: Repository<MedicationAdherence>) =>
      repo
        .createQueryBuilder('adherence')
        .innerJoin(
          PatientMedication,
          'patient_medication',
          'patient_medication.patient_medication_id = adherence.patient_medication_id',
        )
        .leftJoin('patient_medication.medication', 'medication')
        .leftJoin('adherence.medication_plan', 'plan')
        .where('patient_medication.patient_id = :patientId', {
          patientId: patient.patient_id,
        })
        .andWhere('adherence.expected_at BETWEEN :from AND :to', {
          from: range.from,
          to: range.to,
        })
        .select([
          'adherence.adherence_id AS adherence_id',
          'adherence.patient_medication_id AS patient_medication_id',
          'medication.name AS medication_name',
          'patient_medication.custom_name AS custom_name',
          'plan.quantity_per_dose AS quantity_per_dose',
          'plan.time_of_day AS scheduled_times',
          'adherence.expected_at AS expected_at',
          'adherence.taken_at AS taken_at',
          'adherence.status AS status',
        ])
        .orderBy('adherence.expected_at', 'DESC')
        .limit(2000)
        .getRawMany<MedicationDoseRow>();

    try {
      // Actor-bound transaction: the join into `patient_medications` is filtered
      // by RLS, so running this on a pooled connection would quietly return
      // nothing for a legitimate caregiver.
      const rows = this.rls
        ? await this.rls.withActor((manager) =>
            buildQuery(manager.getRepository(MedicationAdherence)),
          )
        : await buildQuery(this.adherenceRepo);

      return rows.map((row) => ({
        ...row,
        // pg may hand back a string for `time[]`; normalize once, here.
        scheduled_times: normalizeScheduledTimes(row.scheduled_times),
      }));
    } catch (error) {
      // A missing actor context is NOT "no medication data": surfacing it as an
      // empty chart would hide an authorization/configuration fault behind a
      // plausible-looking clinical answer. Every other failure keeps the
      // existing degraded-to-empty behaviour the UI already relies on.
      const message = (error as Error).message ?? '';
      if (message.includes('RLS_CONTEXT')) throw error;
      this.logger.warn(`medication aggregation skipped: ${message}`);
      return [];
    }
  }

  async aggregate(
    patient: Patient,
    range: ResolvedRange,
    limitPerDay = 50,
  ): Promise<ProgressDomainResult> {
    const doses = await this.fetchDoses(patient, {
      from: range.from,
      to: range.to,
    });
    const timezone = patient.timezone;
    const events = doses.map((dose) => this.toEvent(dose, timezone));
    const days = groupEventsByDayKeys(events, allDayKeys(range), {
      limitPerDay,
    });

    return {
      days,
      charts: buildMedicationCharts(doses, range, timezone),
      months: toMonthInfos(
        [
          {
            tab: 'medications',
            timestamps: doses.map((dose) => dose.expected_at),
          },
        ],
        timezone,
      ),
      event_count: events.length,
    };
  }

  /** Count of recorded doses per local month (export month picker source). */
  months(doses: MedicationDoseRow[], timezone: string) {
    return toMonthInfos(
      [
        {
          tab: 'medications',
          timestamps: doses.map((dose) => dose.expected_at),
        },
      ],
      timezone,
    );
  }

  private toEvent(dose: MedicationDoseRow, timezone: string): ProgressEvent {
    const { label, tone } = adherenceLabel(dose.status);
    const takenAt = dose.taken_at ? new Date(dose.taken_at) : null;
    const expectedAt = new Date(dose.expected_at);

    const fields: ProgressField[] = [];
    const dosage = formatDosage(dose.quantity_per_dose);
    if (dosage) fields.push({ key: 'dosage', label: 'دوز', value: dosage });

    const scheduled = scheduledLabel(
      dose.scheduled_times,
      expectedAt,
      timezone,
    );
    if (scheduled)
      fields.push({ key: 'scheduled', label: 'ساعت مصرف', value: scheduled });

    if (takenAt) {
      fields.push({
        key: 'taken_at',
        label: 'زمان ثبت',
        value: toLocalTime(takenAt, timezone),
        tone:
          tone === 'warning'
            ? 'warning'
            : tone === 'positive'
              ? 'positive'
              : 'neutral',
      });
      const delayMinutes = Math.round(
        (takenAt.getTime() - expectedAt.getTime()) / 60000,
      );
      if (delayMinutes >= 15) {
        fields.push({
          key: 'delay',
          label: 'تأخیر',
          value: formatDelay(delayMinutes),
          tone: 'warning',
        });
      } else if (delayMinutes <= -15) {
        fields.push({
          key: 'early',
          label: 'زودتر',
          value: formatDelay(Math.abs(delayMinutes)),
          tone: 'info',
        });
      }
    }

    return {
      id: dose.adherence_id,
      tab: 'medications',
      kind: 'medication_dose',
      title: dose.medication_name || dose.custom_name || 'دارو',
      at: expectedAt.toISOString(),
      day_key: toLocalDayKey(expectedAt, timezone),
      time: toLocalTime(expectedAt, timezone),
      patient_medication_id: dose.patient_medication_id,
      status: { code: String(dose.status).toLowerCase(), label, tone },
      fields,
    };
  }
}

/**
 * Pure chart builder — no DB, unit-testable with fixtures.
 *
 * `progress` for the headline adherence rate and `stacked_bar` for the daily
 * composition: adherence is a part-of-whole question per day, which a line
 * chart cannot express (a day with 1 of 2 taken looks identical to 100%).
 */
export function buildMedicationSummary(
  doses: MedicationDoseRow[],
  timezone: string,
): MedicationSummary {
  const perDay = new Map<
    string,
    {
      taken: number;
      late: number;
      missed: number;
      skipped: number;
      pending: number;
    }
  >();
  const bump = (dayKey: string, status: AdherenceStatus) => {
    const entry = perDay.get(dayKey) ?? {
      taken: 0,
      late: 0,
      missed: 0,
      skipped: 0,
      pending: 0,
    };
    entry[status] = (entry[status] ?? 0) + 1;
    perDay.set(dayKey, entry);
  };

  let taken = 0;
  let late = 0;
  let missed = 0;
  let skipped = 0;
  let pending = 0;

  for (const dose of doses) {
    const dayKey = toLocalDayKey(dose.expected_at, timezone);
    const status = String(dose.status).toLowerCase() as AdherenceStatus;
    if (status === AdherenceStatus.TAKEN) taken += 1;
    else if (status === AdherenceStatus.LATE) late += 1;
    else if (status === AdherenceStatus.MISSED) missed += 1;
    else if (status === AdherenceStatus.SKIPPED) skipped += 1;
    else if (status === AdherenceStatus.PENDING) pending += 1;
    if (Object.values(AdherenceStatus).includes(status)) {
      bump(dayKey, status);
    }
  }

  const due = taken + late + missed + skipped;
  const per_day = [...perDay.entries()]
    .map(([day_key, counts]) => ({ day_key, ...counts }))
    .sort((a, b) => (a.day_key < b.day_key ? -1 : 1));
  const best = per_day.reduce<{ day_key: string; taken: number } | null>(
    (acc, day) =>
      !acc || day.taken > acc.taken
        ? { day_key: day.day_key, taken: day.taken }
        : acc,
    null,
  );

  return {
    total: doses.length,
    taken,
    late,
    missed,
    skipped,
    pending,
    adherence_percent:
      due > 0 ? roundTo(((taken + late) / due) * 100, 0) : null,
    best_day: best && best.taken > 0 ? best : null,
    per_day,
  };
}

export function buildMedicationCharts(
  doses: MedicationDoseRow[],
  range: ResolvedRange,
  timezone: string,
): ProgressChart[] {
  const summary = buildMedicationSummary(doses, timezone);
  const dayKeys = allDayKeys(range);
  const perDay = new Map(summary.per_day.map((day) => [day.day_key, day]));

  const stacked: ProgressChart = {
    id: MEDICATION_SECTIONS.DAILY_STATUS,
    section_id: MEDICATION_SECTIONS.DAILY_STATUS,
    title: 'وضعیت روزانه مصرف',
    subtitle: `${range.days} روز`,
    type: 'stacked_bar',
    summary: {
      label: 'کل دوزها',
      value: summary.total,
      unit: null,
      tone: 'neutral',
    },
    axis: { unit: 'دوز', min: 0, max: null, reference: null },
    series: [
      seriesFor(dayKeys, perDay, 'taken', 'مصرف شد', 'success'),
      seriesFor(dayKeys, perDay, 'late', 'با تأخیر', 'warning'),
      seriesFor(dayKeys, perDay, 'missed', 'فراموش شد', 'danger'),
      seriesFor(dayKeys, perDay, 'skipped', 'رد شد', 'info'),
      seriesFor(dayKeys, perDay, 'pending', 'در انتظار', 'primary'),
    ],
    empty: summary.total === 0,
  };

  const progress: ProgressChart = {
    id: MEDICATION_SECTIONS.ADHERENCE_PROGRESS,
    section_id: MEDICATION_SECTIONS.ADHERENCE_PROGRESS,
    title: 'درصد پایبندی',
    subtitle:
      summary.adherence_percent === null
        ? 'بدون دوزِ رسیده'
        : 'نسبت مصرف‌شده به دوزهای رسیده',
    type: 'progress',
    summary: {
      label: 'پایبندی',
      value: summary.adherence_percent,
      unit: '٪',
      tone:
        summary.adherence_percent === null
          ? 'neutral'
          : summary.adherence_percent >= 80
            ? 'positive'
            : summary.adherence_percent >= 50
              ? 'warning'
              : 'danger',
    },
    values: [
      {
        key: 'taken',
        label: 'مصرف شد',
        value: summary.taken,
        tone: 'positive',
      },
      { key: 'late', label: 'با تأخیر', value: summary.late, tone: 'warning' },
      {
        key: 'missed',
        label: 'فراموش شد',
        value: summary.missed,
        tone: 'danger',
      },
      {
        key: 'skipped',
        label: 'رد شد',
        value: summary.skipped,
        tone: 'neutral',
      },
      {
        key: 'pending',
        label: 'در انتظار',
        value: summary.pending,
        tone: 'info',
      },
    ],
    empty: summary.total === 0,
  };

  return [progress, stacked];
}

function seriesFor(
  dayKeys: string[],
  perDay: Map<string, MedicationSummary['per_day'][number]>,
  key: keyof MedicationSummary['per_day'][number],
  label: string,
  color_key: ProgressSeriesColor,
): ProgressSeriesColorPoint {
  return {
    id: String(key),
    label,
    color_key,
    points: dayKeys.map((day_key) => ({
      day_key,
      value: Number(perDay.get(day_key)?.[key] ?? 0),
    })),
  };
}

export function formatDosage(
  quantity: string | null | undefined,
): string | null {
  if (quantity == null || quantity === '') return null;
  const value = String(quantity).trim();
  return /^\d+(\.\d+)?$/.test(value) ? `${value} عدد` : value;
}

export function scheduledLabel(
  scheduledTimes: string[] | null,
  expectedAt: Date,
  timezone: string,
): string | null {
  if (Array.isArray(scheduledTimes) && scheduledTimes.length) {
    return scheduledTimes.map((time) => time.slice(0, 5)).join(' / ');
  }
  // Fall back to the occurrence time itself, in the subject's timezone.
  return toLocalTime(expectedAt, timezone);
}

export function formatDelay(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours && rest) return `${hours} ساعت و ${rest} دقیقه`;
  if (hours) return `${hours} ساعت`;
  return `${rest} دقیقه`;
}

export function normalizeScheduledTimes(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    const parts = value
      .replace(/[{}"]/g, '')
      .split(',')
      .map((part) => part.trim());
    return parts.filter(Boolean);
  }
  return null;
}

/** Average taken-doses-per-active-day — reused by the PDF narrative. */
export function averageDailyTaken(
  doses: MedicationDoseRow[],
  timezone: string,
): number {
  const summary = buildMedicationSummary(doses, timezone);
  if (!summary.per_day.length) return 0;
  const daysWithDoses = summary.per_day.filter(
    (day) => day.taken + day.late + day.missed + day.skipped + day.pending > 0,
  ).length;
  if (!daysWithDoses) return 0;
  return roundTo((summary.taken + summary.late) / daysWithDoses, 1);
}
