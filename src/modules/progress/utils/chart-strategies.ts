import {
  ProgressChart,
  ProgressChartAxis,
  ProgressChartType,
} from './progress.types';

/**
 * Chart strategy registry for measurement metrics.
 *
 * Why a registry instead of a `switch (slug)`: the measurement catalogue is
 * data-driven (`measurement.definitions` can grow — a new unit, a new metric,
 * a lab panel), and the Progress screen must keep working for metrics that do
 * not exist yet. A strategy declares *how a definition should be visualized*;
 * the generic fallback guarantees a sensible line chart for anything unknown,
 * so adding a metric never requires touching the dashboard.
 */

export interface MeasurementDefinitionLike {
  id: string;
  slug: string;
  display_name: string;
  category: string;
  value_type: string;
  default_unit_code: string;
}

export interface MeasurementSeriesSpec {
  /** `value` for single metrics, else the component key (systolic, ...). */
  component_key: string;
  label: string;
  color_key: 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
}

export interface MeasurementStrategy {
  id: string;
  /** Lower number wins when several strategies match a definition. */
  priority: number;
  matches(
    definition: MeasurementDefinitionLike,
    componentKeys: string[],
  ): boolean;
  /** Sections published for this definition (id pattern: `${slug}__${name}`). */
  sections(definition: MeasurementDefinitionLike): Array<{
    section_id: string;
    title: string;
  }>;
  series(definition: MeasurementDefinitionLike): MeasurementSeriesSpec[];
  chart_type: ProgressChartType;
  reference?(
    definition: MeasurementDefinitionLike,
  ): ProgressChartAxis['reference'];
  axis_unit(definition: MeasurementDefinitionLike): string | null;
  /** True when a reading below `reference.min` should be surfaced as a flag. */
  flag_out_of_range?: boolean;
}

export interface ChartStrategyDecision {
  strategy: MeasurementStrategy;
  section_ids: string[];
}

export abstract class BaseMeasurementStrategy implements MeasurementStrategy {
  abstract id: string;
  priority = 100;
  abstract chart_type: ProgressChartType;
  abstract matches(
    definition: MeasurementDefinitionLike,
    componentKeys: string[],
  ): boolean;
  abstract series(
    definition: MeasurementDefinitionLike,
  ): MeasurementSeriesSpec[];

  sections(definition: MeasurementDefinitionLike): Array<{
    section_id: string;
    title: string;
  }> {
    return [
      {
        section_id: `${definition.slug}__trend`,
        title: definition.display_name,
      },
    ];
  }

  axis_unit(definition: MeasurementDefinitionLike): string | null {
    return definition.default_unit_code ?? null;
  }
}

export class BloodPressureStrategy extends BaseMeasurementStrategy {
  id = 'blood-pressure';
  priority = 10;
  chart_type: ProgressChartType = 'line';

  matches(
    definition: MeasurementDefinitionLike,
    componentKeys: string[],
  ): boolean {
    const slug = definition.slug.toLowerCase();
    return (
      slug.includes('blood-pressure') ||
      slug.includes('blood_pressure') ||
      slug === 'bp' ||
      (componentKeys.includes('systolic') &&
        componentKeys.includes('diastolic'))
    );
  }

  sections(definition: MeasurementDefinitionLike) {
    return [
      {
        section_id: `${definition.slug}__trend`,
        title: 'فشار خون (سیستولیک/دیاستولیک)',
      },
      {
        section_id: `${definition.slug}__distribution`,
        title: 'توزیع فشار خون',
      },
    ];
  }

  series(): MeasurementSeriesSpec[] {
    return [
      { component_key: 'systolic', label: 'سیستولیک', color_key: 'danger' },
      { component_key: 'diastolic', label: 'دیاستولیک', color_key: 'primary' },
    ];
  }

  /** ACC/AHA-ish normal band, only used as a visual reference guide. */
  reference(): ProgressChartAxis['reference'] {
    return { label: 'بازه عادی', min: 70, max: 120 };
  }
}

export class HeartRateStrategy extends BaseMeasurementStrategy {
  id = 'heart-rate';
  priority = 20;
  chart_type: ProgressChartType = 'line';

  matches(definition: MeasurementDefinitionLike): boolean {
    const slug = definition.slug.toLowerCase();
    return (
      slug.includes('heart-rate') ||
      slug.includes('pulse') ||
      slug.includes('bpm')
    );
  }

  series(): MeasurementSeriesSpec[] {
    return [{ component_key: 'value', label: 'ضربان', color_key: 'danger' }];
  }

  reference(
    definition: MeasurementDefinitionLike,
  ): ProgressChartAxis['reference'] {
    const slug = definition.slug.toLowerCase();
    const restingContext =
      slug === 'heart-rate' ||
      slug === 'heart_rate' ||
      slug === 'pulse' ||
      slug === 'bpm' ||
      slug.includes('resting');
    return restingContext ? { label: 'بازه استراحت', min: 60, max: 100 } : null;
  }
}

export class GlucoseStrategy extends BaseMeasurementStrategy {
  id = 'glucose';
  priority = 20;
  chart_type: ProgressChartType = 'line';

  matches(definition: MeasurementDefinitionLike): boolean {
    const slug = definition.slug.toLowerCase();
    return (
      definition.category === 'glucose' ||
      slug.includes('glucose') ||
      slug.includes('sugar')
    );
  }

  series(): MeasurementSeriesSpec[] {
    return [{ component_key: 'value', label: 'قند', color_key: 'warning' }];
  }

  reference(): ProgressChartAxis['reference'] {
    return { label: 'ناشتا (طبیعی)', min: 70, max: 100 };
  }
}

export class WeightStrategy extends BaseMeasurementStrategy {
  id = 'weight';
  priority = 30;
  chart_type: ProgressChartType = 'line';

  matches(definition: MeasurementDefinitionLike): boolean {
    const slug = definition.slug.toLowerCase();
    return (
      slug.includes('weight') ||
      slug === 'mass' ||
      slug === 'body-mass' ||
      slug === 'body_mass'
    );
  }

  series(): MeasurementSeriesSpec[] {
    return [{ component_key: 'value', label: 'وزن', color_key: 'primary' }];
  }
}

export class TemperatureStrategy extends BaseMeasurementStrategy {
  id = 'temperature';
  priority = 30;
  chart_type: ProgressChartType = 'line';

  matches(definition: MeasurementDefinitionLike): boolean {
    const slug = definition.slug.toLowerCase();
    return slug.includes('temperature') || slug.includes('temp');
  }

  series(): MeasurementSeriesSpec[] {
    return [{ component_key: 'value', label: 'دما', color_key: 'warning' }];
  }

  reference(
    definition: MeasurementDefinitionLike,
  ): ProgressChartAxis['reference'] {
    const slug = definition.slug.toLowerCase();
    const environmental =
      slug.includes('room') ||
      slug.includes('ambient') ||
      slug.includes('environment') ||
      slug.includes('outdoor');
    return environmental ? null : { label: 'بازه طبیعی', min: 36, max: 37.5 };
  }
}

export class OxygenSaturationStrategy extends BaseMeasurementStrategy {
  id = 'oxygen-saturation';
  priority = 30;
  chart_type: ProgressChartType = 'line';

  matches(definition: MeasurementDefinitionLike): boolean {
    const slug = definition.slug.toLowerCase();
    return (
      slug.includes('oxygen') || slug.includes('spo2') || slug.includes('sao2')
    );
  }

  series(): MeasurementSeriesSpec[] {
    return [
      { component_key: 'value', label: 'اشباع اکسیژن', color_key: 'info' },
    ];
  }

  reference(): ProgressChartAxis['reference'] {
    return { label: 'طبیعی', min: 95, max: 100 };
  }

  flag_out_of_range = true;
}

/**
 * Fallback for any definition the registry does not recognize: one line chart
 * per numeric component key. Guarantees the dashboard degrades to "readable
 * trend", never to "broken card" or a silently missing metric.
 */
export class GenericMeasurementStrategy extends BaseMeasurementStrategy {
  id = 'generic';
  priority = 1000;
  chart_type: ProgressChartType = 'line';

  matches(): boolean {
    return true;
  }

  sections(definition: MeasurementDefinitionLike) {
    return [
      {
        section_id: `${definition.slug}__trend`,
        title: definition.display_name,
      },
    ];
  }

  series(definition: MeasurementDefinitionLike): MeasurementSeriesSpec[] {
    return [
      {
        component_key: 'value',
        label: definition.display_name,
        color_key: 'primary',
      },
    ];
  }
}

export class ProgressChartStrategyRegistry {
  private readonly strategies: MeasurementStrategy[];

  constructor(strategies?: MeasurementStrategy[]) {
    this.strategies = [...(strategies ?? DEFAULT_MEASUREMENT_STRATEGIES)].sort(
      (a, b) => a.priority - b.priority,
    );
  }

  /** First matching strategy wins; the generic one always matches. */
  resolve(
    definition: MeasurementDefinitionLike,
    componentKeys: string[],
  ): MeasurementStrategy {
    for (const strategy of this.strategies) {
      if (strategy.matches(definition, componentKeys)) return strategy;
    }
    return new GenericMeasurementStrategy();
  }

  registered(): string[] {
    return this.strategies.map((strategy) => strategy.id);
  }
}

export const DEFAULT_MEASUREMENT_STRATEGIES: MeasurementStrategy[] = [
  new BloodPressureStrategy(),
  new HeartRateStrategy(),
  new GlucoseStrategy(),
  new WeightStrategy(),
  new TemperatureStrategy(),
  new OxygenSaturationStrategy(),
  new GenericMeasurementStrategy(),
];

/** Distribution buckets reused by BP + symptom severity charts. */
export function distributionChart(
  sectionId: string,
  title: string,
  buckets: Array<{ key: string; label: string; value: number }>,
  unit: string | null,
): ProgressChart {
  const total = buckets.reduce((sum, bucket) => sum + bucket.value, 0);
  const top = buckets.reduce<(typeof buckets)[number] | null>(
    (acc, bucket) => (!acc || bucket.value > acc.value ? bucket : acc),
    null,
  );
  return {
    id: sectionId,
    section_id: sectionId,
    title,
    type: 'distribution',
    summary: {
      label: 'کل ثبت‌ها',
      value: total,
      unit,
      tone: 'neutral',
    },
    subtitle: top && top.value ? `شایع‌ترین: ${top.label}` : undefined,
    values: buckets,
    empty: total === 0,
  };
}
