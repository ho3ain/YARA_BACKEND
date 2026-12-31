import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import { AdherenceStatus } from '../../medication-adherence/enums/adherence-status.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ProgressChart,
  ProgressDomainResult,
  ProgressEvent,
  ProgressField,
  ProgressFieldTone,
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
  dosage_form?: string | null;
  appearance_icon?: string | null;
  appearance_color?: string | null;
  quantity_per_dose: string | null;
  scheduled_times: string[] | null;
  expected_at: Date | string;
  taken_at: Date | string | null;
  status: AdherenceStatus;
  /** Operational intake log fields — present only on user-recorded actions. */
  intake_log_id?: string | null;
  intake_note?: string | null;
  intake_dose_taken?: number | null;
  intake_taken_at?: Date | string | null;
  intake_created_at?: Date | string | null;
  intake_status?: string | null;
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
        .leftJoin(
          'medication.medication_intake_logs',
          'intake',
          'intake.patient_medication_id = adherence.patient_medication_id AND intake.expected_at = adherence.expected_at',
        )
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
          'patient_medication.appearance_icon AS appearance_icon',
          'patient_medication.appearance_color AS appearance_color',
          'medication.dosage_form AS dosage_form',
          'plan.quantity_per_dose AS quantity_per_dose',
          'plan.time_of_day AS scheduled_times',
          'adherence.expected_at AS expected_at',
          'adherence.taken_at AS taken_at',
          'adherence.status AS status',
          'intake.log_id AS intake_log_id',
          'intake.note AS intake_note',
          'intake.dose_taken AS intake_dose_taken',
          'intake.taken_at AS intake_taken_at',
          'intake.created_at AS intake_created_at',
          'intake.status AS intake_status',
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

  /**
   * User-recorded medication actions only.
   *
   * `medication_adherence` is a rebuildable projection that also contains
   * PENDING and auto-MISSED rows for doses nobody acted on; the report list
   * must never show those as if the patient had recorded them. The operational
   * `medication_intake_logs` table is the source of truth for recorded
   * TAKEN / MISSED / SKIPPED actions and carries the note, dose and action
   * timestamp the list needs.
   */
  async fetchRecordedEvents(
    patient: Patient,
    range: { from: Date; to: Date },
  ): Promise<MedicationDoseRow[]> {
    const buildQuery = (repo: Repository<MedicationAdherence>) =>
      repo
        .createQueryBuilder('adherence')
        .innerJoin(
          MedicationIntakeLog,
          'intake',
          'intake.patient_medication_id = adherence.patient_medication_id AND intake.expected_at = adherence.expected_at',
        )
        .innerJoin(
          PatientMedication,
          'patient_medication',
          'patient_medication.patient_medication_id = intake.patient_medication_id',
        )
        .leftJoin('patient_medication.medication', 'medication')
        .leftJoin('adherence.medication_plan', 'plan')
        .where('patient_medication.patient_id = :patientId', {
          patientId: patient.patient_id,
        })
        .andWhere(
          'COALESCE(intake.taken_at, intake.created_at) BETWEEN :from AND :to',
          { from: range.from, to: range.to },
        )
        .select([
          'intake.log_id AS adherence_id',
          'intake.patient_medication_id AS patient_medication_id',
          'medication.name AS medication_name',
          'patient_medication.custom_name AS custom_name',
          'patient_medication.appearance_icon AS appearance_icon',
          'patient_medication.appearance_color AS appearance_color',
          'medication.dosage_form AS dosage_form',
          'plan.quantity_per_dose AS quantity_per_dose',
          'plan.time_of_day AS scheduled_times',
          'intake.expected_at AS expected_at',
          'intake.taken_at AS taken_at',
          'intake.status AS status',
          'intake.log_id AS intake_log_id',
          'intake.note AS intake_note',
          'intake.dose_taken AS intake_dose_taken',
          'intake.taken_at AS intake_taken_at',
          'intake.created_at AS intake_created_at',
          'intake.status AS intake_status',
        ])
        .orderBy('COALESCE(intake.taken_at, intake.created_at)', 'DESC')
        .limit(3000)
        .getRawMany<Record<string, unknown>>();

    try {
      const rows = this.rls
        ? await this.rls.withActor((manager) =>
            buildQuery(manager.getRepository(MedicationAdherence)),
          )
        : await buildQuery(this.adherenceRepo);
      return rows.map((row) => ({
        adherence_id: String(row.adherence_id),
        patient_medication_id: String(row.patient_medication_id),
        medication_name: (row.medication_name as string | null) ?? null,
        custom_name: (row.custom_name as string | null) ?? null,
        appearance_icon: (row.appearance_icon as string | null) ?? null,
        appearance_color: (row.appearance_color as string | null) ?? null,
        dosage_form: (row.dosage_form as string | null) ?? null,
        quantity_per_dose: (row.quantity_per_dose as string | null) ?? null,
        scheduled_times: normalizeScheduledTimes(row.scheduled_times),
        expected_at: row.expected_at as Date | string,
        taken_at: (row.taken_at as Date | string | null) ?? null,
        status: mapIntakeStatus(row.status),
        intake_log_id: String(row.intake_log_id),
        intake_note: (row.intake_note as string | null) ?? null,
        intake_dose_taken:
          row.intake_dose_taken == null ? null : Number(row.intake_dose_taken),
        intake_created_at:
          (row.intake_created_at as Date | string | null) ?? null,
        intake_status: (row.intake_status as string | null) ?? null,
      }));
    } catch (error) {
      const message = (error as Error).message ?? '';
      if (message.includes('RLS_CONTEXT')) throw error;
      this.logger.warn(`recorded medication events skipped: ${message}`);
      return [];
    }
  }

  async aggregate(
    patient: Patient,
    range: ResolvedRange,
    limitPerDay = 50,
  ): Promise<ProgressDomainResult> {
    const window = { from: range.from, to: range.to };
    // Charts describe expected doses (including pending); the report list only
    // carries actions the patient actually recorded.
    const [doses, recorded] = await Promise.all([
      this.fetchDoses(patient, window),
      this.fetchRecordedEvents(patient, window),
    ]);
    const timezone = patient.timezone;
    const events = recorded.map((dose) => this.toEvent(dose, timezone));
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
            timestamps: recorded.map((dose) =>
              recordedAtOf(dose).toISOString(),
            ),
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
    const { label, tone } = recordedAdherenceLabel(dose.status);
    const expectedAt = new Date(dose.expected_at);
    const recordedAt = recordedAtOf(dose);
    const recordedTime = toLocalTime(recordedAt, timezone);

    const fields: ProgressField[] = [];
    const dosage = recordedDosage(dose);
    if (dosage) fields.push({ key: 'dose', label: 'دوز', value: dosage });

    const scheduled = scheduledLabel(
      dose.scheduled_times,
      expectedAt,
      timezone,
    );
    if (scheduled)
      fields.push({ key: 'scheduled', label: 'ساعت مقرر', value: scheduled });

    return {
      id: dose.adherence_id,
      tab: 'medications',
      kind: 'medication_dose',
      title: dose.custom_name || dose.medication_name || 'دارو',
      at: recordedAt.toISOString(),
      day_key: toLocalDayKey(recordedAt, timezone),
      time: recordedTime,
      recorded_at: recordedAt.toISOString(),
      recorded_time: recordedTime,
      primary_value: dosage ?? undefined,
      patient_medication_id: dose.patient_medication_id,
      appearance_icon: dose.appearance_icon ?? null,
      appearance_color: dose.appearance_color ?? null,
      dosage_form: dose.dosage_form ?? null,
      status: { code: String(dose.status).toLowerCase(), label, tone },
      fields,
      note: dose.intake_note?.trim() || null,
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

/** First non-null timestamp of the actual user action. */
export function recordedAtOf(dose: MedicationDoseRow): Date {
  const candidates = [
    dose.intake_taken_at,
    dose.intake_created_at,
    dose.taken_at,
    dose.expected_at,
  ];
  for (const candidate of candidates) {
    if (candidate == null) continue;
    if (!(candidate instanceof Date) && typeof candidate !== 'string') continue;
    const value = new Date(candidate);
    if (!Number.isNaN(value.getTime())) return value;
  }
  return new Date();
}

/** Map an operational intake status to the canonical adherence status. */
export function mapIntakeStatus(value: unknown): AdherenceStatus {
  const normalized =
    typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (normalized === 'TAKEN') return AdherenceStatus.TAKEN;
  if (normalized === 'SKIPPED') return AdherenceStatus.SKIPPED;
  if (normalized === 'MISSED') return AdherenceStatus.MISSED;
  return AdherenceStatus.PENDING;
}

/**
 * Outcome wording for recorded actions: the list is a log of what the patient
 * did ("مصرف کردم" / "مصرف نشد"), not a schedule of pending doses.
 */
export function recordedAdherenceLabel(status: AdherenceStatus): {
  label: string;
  tone: ProgressFieldTone;
} {
  switch (status) {
    case AdherenceStatus.TAKEN:
      return { label: 'مصرف شد', tone: 'positive' };
    case AdherenceStatus.LATE:
      return { label: 'مصرف شد (با تأخیر)', tone: 'warning' };
    case AdherenceStatus.SKIPPED:
      return { label: 'مصرف نشد', tone: 'neutral' };
    case AdherenceStatus.MISSED:
      return { label: 'مصرف نشد', tone: 'danger' };
    default:
      return adherenceLabel(String(status));
  }
}

/** «2 قرص» / «5 میلی‌لیتر» from the recorded dose or the plan quantity. */
export function recordedDosage(dose: MedicationDoseRow): string | null {
  const form = (dose.dosage_form ?? '').trim();
  const taken = dose.intake_dose_taken;
  if (taken != null && Number.isFinite(Number(taken))) {
    const amount = String(Number(taken));
    return [amount, form].filter(Boolean).join(' ');
  }
  const planned = formatDosage(dose.quantity_per_dose);
  if (!planned) return form || null;
  // Plain numeric quantity + known dosage form reads better as «2 قرص».
  if (form && /^\d+(\.\d+)? عدد$/.test(planned)) {
    return `${planned.slice(0, -4)} ${form}`.trim();
  }
  return planned;
}
