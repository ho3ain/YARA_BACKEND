import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { RlsContextService } from '../../security/services/rls-context.service';

import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  ProgressChart,
  ProgressDomainResult,
  ProgressEvent,
  ProgressField,
  ProgressSeriesPoint,
  ResolvedRange,
} from '../utils/progress.types';
import {
  DEFAULT_MEASUREMENT_STRATEGIES,
  MeasurementDefinitionLike,
  ProgressChartStrategyRegistry,
  distributionChart,
} from '../utils/chart-strategies';
import {
  groupEventsByDayKeys,
  roundTo,
  toMonthInfos,
} from '../utils/day-bucket.util';
import { toLocalDayKey, toLocalTime } from '../utils/timezone.util';
import { allDayKeys } from '../utils/day-keys.util';

/** One component row, flattened by the raw query below. */
/** True when the failure is a fail-closed security-context refusal. */
export function isRlsContextFailure(error: unknown): boolean {
  const message = (error as { message?: string } | null)?.message ?? '';
  return message.includes('RLS_CONTEXT_');
}

export interface MeasurementRow {
  record_id: string;
  definition_id: string;
  slug: string;
  display_name: string;
  category: string;
  value_type: string;
  default_unit_code: string;
  component_key: string;
  normalized_value: number;
  entered_value: number;
  entered_unit_code: string;
  entered_unit_symbol: string;
  normalized_unit_code: string;
  normalized_unit_symbol: string;
  recorded_at: Date | string;
  note: string | null;
}

export interface MeasurementRecordGroup {
  record_id: string;
  definition: MeasurementDefinitionLike;
  recorded_at: Date;
  note: string | null;
  values: Map<string, { value: number; unit: string; symbol: string }>;
}

/**
 * ProgressMeasurementAggregationService — Measurements tab read model.
 *
 * A record is a *group* of components (systolic + diastolic belong to one
 * reading), so the service groups by `record_id` before anything else: the
 * list shows one card per reading, while a chart series is per component key.
 *
 * Chart selection is delegated to `ProgressChartStrategyRegistry` so a new
 * measurement definition in the catalogue gets a chart without a deploy.
 */
@Injectable()
export class ProgressMeasurementAggregationService {
  private readonly logger = new Logger(
    ProgressMeasurementAggregationService.name,
  );
  private readonly registry = new ProgressChartStrategyRegistry(
    DEFAULT_MEASUREMENT_STRATEGIES,
  );

  constructor(
    @InjectRepository(MeasurementRecord)
    private readonly recordRepo: Repository<MeasurementRecord>,
    private readonly rls: RlsContextService,
  ) {}

  sections(): string[] {
    // Dynamic — the aggregation layer resolves them per subject.
    return [];
  }

  get registryRef(): ProgressChartStrategyRegistry {
    return this.registry;
  }

  async fetchRows(
    patient: Patient,
    range: { from: Date; to: Date },
  ): Promise<MeasurementRow[]> {
    try {
      // `measurement.records` is RLS-protected: the read must run in a
      // transaction that carries the requesting actor, otherwise the policies
      // match nothing and an authorized patient would see an empty history.
      return await this.rls.withActor((manager) =>
        manager
          .getRepository(MeasurementRecord)
          .createQueryBuilder('record')
          .innerJoin('record.components', 'component')
          .innerJoin('record.measurement_definition', 'definition')
          .leftJoin('record.entered_unit', 'entered_unit')
          .leftJoin('record.normalized_unit', 'normalized_unit')
          .where('record.patient_id = :patientId', {
            patientId: patient.patient_id,
          })
          .andWhere('record.recorded_at BETWEEN :from AND :to', {
            from: range.from,
            to: range.to,
          })
          .select([
            'record.id AS record_id',
            'definition.id AS definition_id',
            'definition.slug AS slug',
            'definition.display_name AS display_name',
            'definition.category AS category',
            'definition.value_type AS value_type',
            'definition.default_unit_code AS default_unit_code',
            'component.component_key AS component_key',
            'component.normalized_value AS normalized_value',
            'component.value AS entered_value',
            'COALESCE(entered_unit.code, record.entered_unit_code) AS entered_unit_code',
            'COALESCE(entered_unit.symbol, record.entered_unit_code) AS entered_unit_symbol',
            'COALESCE(normalized_unit.code, definition.default_unit_code) AS normalized_unit_code',
            'COALESCE(normalized_unit.symbol, definition.default_unit_code) AS normalized_unit_symbol',
            'record.recorded_at AS recorded_at',
            'record.note AS note',
          ])
          .orderBy('record.recorded_at', 'DESC')
          .limit(3000)
          .getRawMany<MeasurementRow>(),
      );
    } catch (error) {
      if (isRlsContextFailure(error)) {
        // A missing/ambiguous security context must not be presented as
        // "this patient has no measurements".
        throw error;
      }
      this.logger.warn(
        `measurement aggregation skipped: ${(error as Error).message}`,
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
    const groups = groupRows(rows);
    const events = groups.map((group) => this.toEvent(group, timezone));

    return {
      days: groupEventsByDayKeys(events, allDayKeys(range), {
        limitPerDay,
      }),
      charts: buildMeasurementCharts(groups, range, timezone, this.registry),
      months: toMonthInfos(
        [
          {
            tab: 'measurements',
            timestamps: groups.map((group) => group.recorded_at),
          },
        ],
        timezone,
      ),
      event_count: events.length,
    };
  }

  /** Section ids this subject actually has data for (drives customization). */
  sectionsFor(rows: MeasurementRow[]): string[] {
    const groups = groupRows(rows);
    const ids: string[] = [];
    for (const group of groups.values()) {
      const strategy = this.registry.resolve(group.definition, [
        ...group.values.keys(),
      ]);
      for (const section of strategy.sections(group.definition)) {
        if (!ids.includes(section.section_id)) ids.push(section.section_id);
      }
    }
    return ids;
  }

  private toEvent(
    group: MeasurementRecordGroup,
    timezone: string,
  ): ProgressEvent {
    const fields: ProgressField[] = [];
    for (const spec of this.registry
      .resolve(group.definition, [...group.values.keys()])
      .series(group.definition)) {
      const entry = group.values.get(spec.component_key);
      if (!entry) continue;
      fields.push({
        key: spec.component_key,
        label: spec.label,
        value: `${formatValue(entry.value)}${entry.symbol ? ` ${entry.symbol}` : ''}`,
        tone: 'neutral',
      });
    }
    // Custom definitions with no strategy series still render their real values.
    if (!fields.length) {
      for (const [key, entry] of group.values.entries()) {
        fields.push({
          key,
          label: key,
          value: `${formatValue(entry.value)}${entry.symbol ? ` ${entry.symbol}` : ''}`,
          tone: 'neutral',
        });
      }
    }
    const primaryValue = fields.length
      ? fields.map((field) => field.value).join(' / ')
      : null;
    const recordedTime = toLocalTime(group.recorded_at, timezone);

    return {
      id: group.record_id,
      tab: 'measurements',
      kind: `measurement_${group.definition.slug}`,
      title: group.definition.display_name,
      at: group.recorded_at.toISOString(),
      day_key: toLocalDayKey(group.recorded_at, timezone),
      time: recordedTime,
      recorded_at: group.recorded_at.toISOString(),
      recorded_time: recordedTime,
      primary_value: primaryValue,
      fields,
      note: group.note,
    };
  }
}

/** Flatten component rows into one group per measurement record. */
export function groupRows(rows: MeasurementRow[]): MeasurementRecordGroup[] {
  const byRecord = new Map<string, MeasurementRecordGroup>();

  for (const row of rows) {
    let group = byRecord.get(row.record_id);
    if (!group) {
      group = {
        record_id: row.record_id,
        definition: {
          id: row.definition_id,
          slug: row.slug,
          display_name: row.display_name,
          category: row.category,
          value_type: row.value_type,
          default_unit_code: row.default_unit_code,
        },
        recorded_at: new Date(row.recorded_at),
        note: row.note ?? null,
        values: new Map(),
      };
      byRecord.set(row.record_id, group);
    }
    const normalized =
      row.normalized_value == null || Number.isNaN(Number(row.normalized_value))
        ? row.entered_value
        : row.normalized_value;
    group.values.set(row.component_key, {
      value: Number(normalized ?? 0),
      unit: row.normalized_unit_code,
      symbol: row.normalized_unit_symbol || row.entered_unit_symbol,
    });
  }

  return [...byRecord.values()].sort((a, b) =>
    a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : 0,
  );
}

/**
 * Per-record values averaged into one point per local day (a patient who
 * measures three times a day should see one daily point, not a saw-tooth).
 */
function dailySeries(
  groups: MeasurementRecordGroup[],
  componentKey: string,
  dayKeys: string[],
  timezone: string,
): {
  points: ProgressSeriesPoint[];
  latest: number | null;
  min: number | null;
  max: number | null;
} {
  const buckets = new Map<string, number[]>();
  for (const group of groups) {
    const entry = group.values.get(componentKey);
    if (!entry || Number.isNaN(entry.value)) continue;
    const dayKey = toLocalDayKey(group.recorded_at, timezone);
    const list = buckets.get(dayKey);
    if (list) list.push(entry.value);
    else buckets.set(dayKey, [entry.value]);
  }

  const byDay = new Map<string, number>();
  for (const [dayKey, values] of buckets) {
    byDay.set(
      dayKey,
      roundTo(values.reduce((sum, v) => sum + v, 0) / values.length, 1),
    );
  }

  const points = dayKeys.map((day_key) => ({
    day_key,
    value: byDay.get(day_key) ?? null,
  }));

  const numeric = [...byDay.values()];
  return {
    points,
    latest: numeric.length ? numeric[numeric.length - 1] : null,
    min: numeric.length ? Math.min(...numeric) : null,
    max: numeric.length ? Math.max(...numeric) : null,
  };
}

export function buildMeasurementCharts(
  groups: MeasurementRecordGroup[],
  range: ResolvedRange,
  timezone: string,
  registry: ProgressChartStrategyRegistry = new ProgressChartStrategyRegistry(
    DEFAULT_MEASUREMENT_STRATEGIES,
  ),
): ProgressChart[] {
  const dayKeys = allDayKeys(range);
  const byDefinition = new Map<string, MeasurementRecordGroup[]>();
  for (const group of groups) {
    const list = byDefinition.get(group.definition.id);
    if (list) list.push(group);
    else byDefinition.set(group.definition.id, [group]);
  }

  const charts: ProgressChart[] = [];

  for (const definitionGroups of byDefinition.values()) {
    const definition = definitionGroups[0].definition;
    const componentKeys = [
      ...new Set(definitionGroups.flatMap((g) => [...g.values.keys()])),
    ];
    const strategy = registry.resolve(definition, componentKeys);
    const specs = strategy
      .series(definition)
      // A definition may store its single number under a non-`value` key
      // (e.g. `systolic` only); fall back to whatever components exist.
      .filter(
        (spec) =>
          componentKeys.includes(spec.component_key) ||
          componentKeys.length <= 1,
      )
      .map((spec) => ({
        ...spec,
        component_key: componentKeys.includes(spec.component_key)
          ? spec.component_key
          : (componentKeys[0] ?? spec.component_key),
      }));

    const sections = strategy.sections(definition);
    const series = specs.map((spec) => ({
      id: spec.component_key,
      label: spec.label,
      color_key: spec.color_key,
      points: dailySeries(
        definitionGroups,
        spec.component_key,
        dayKeys,
        timezone,
      ).points,
    }));

    const primary = specs[0]
      ? dailySeries(definitionGroups, specs[0].component_key, dayKeys, timezone)
      : null;

    const axis = {
      unit: strategy.axis_unit(definition),
      min: primary?.min ?? null,
      max: primary?.max ?? null,
      reference: strategy.reference?.(definition) ?? null,
    };

    const trendSection =
      sections.find((section) => section.section_id.endsWith('__trend')) ??
      sections[0];
    charts.push({
      id: trendSection.section_id,
      section_id: trendSection.section_id,
      title: trendSection.title,
      subtitle: `${definitionGroups.length} ثبت در ${range.days} روز`,
      type: strategy.chart_type,
      summary: {
        label: specs[0]?.label ?? 'مقدار',
        value: primary?.latest ?? null,
        unit: axis.unit,
        tone: 'neutral',
      },
      axis,
      series,
      empty: definitionGroups.length === 0,
    });

    const distributionSection = sections.find((section) =>
      section.section_id.endsWith('__distribution'),
    );
    if (distributionSection) {
      charts.push(
        buildDistribution(
          distributionSection,
          definitionGroups,
          specs[0]?.component_key ?? componentKeys[0],
          timezone,
          axis.unit,
        ),
      );
    }
  }

  return charts;
}

function buildDistribution(
  section: { section_id: string; title: string },
  groups: MeasurementRecordGroup[],
  componentKey: string | undefined,
  timezone: string,
  unit: string | null,
): ProgressChart {
  void timezone;
  const buckets = [
    { key: 'low', label: 'پایین', test: (v: number) => v < 90 },
    { key: 'normal', label: 'طبیعی', test: (v: number) => v >= 90 && v <= 120 },
    {
      key: 'elevated',
      label: 'مرزی',
      test: (v: number) => v > 120 && v <= 140,
    },
    { key: 'high', label: 'بالا', test: (v: number) => v > 140 },
  ];
  const counts = new Map(buckets.map((bucket) => [bucket.key, 0]));

  for (const group of groups) {
    const value = componentKey
      ? group.values.get(componentKey)?.value
      : undefined;
    if (value == null || Number.isNaN(value)) continue;
    for (const bucket of buckets) {
      if (bucket.test(value)) {
        counts.set(bucket.key, (counts.get(bucket.key) ?? 0) + 1);
        break;
      }
    }
  }

  return distributionChart(
    section.section_id,
    section.title,
    buckets.map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      value: counts.get(bucket.key) ?? 0,
    })),
    unit,
  );
}

export function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(roundTo(value, 2));
}
