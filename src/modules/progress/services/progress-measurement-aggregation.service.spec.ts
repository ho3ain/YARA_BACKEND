import {
  groupRows,
  type MeasurementRow,
} from './progress-measurement-aggregation.service';
import {
  ProgressChartStrategyRegistry,
  type MeasurementDefinitionLike,
} from '../utils/chart-strategies';

function measurementRow(): MeasurementRow {
  return {
    record_id: 'record-1',
    definition_id: 'definition-weight',
    slug: 'weight',
    display_name: 'وزن بدن',
    category: 'body',
    value_type: 'single',
    default_unit_code: 'kg',
    component_key: 'value',
    normalized_value: 72.5747792,
    entered_value: 160,
    entered_unit_code: 'lb',
    entered_unit_symbol: 'lb',
    normalized_unit_code: 'kg',
    normalized_unit_symbol: 'kg',
    recorded_at: new Date('2026-10-01T12:00:00.000Z'),
    note: null,
  };
}

function definition(
  overrides: Partial<MeasurementDefinitionLike>,
): MeasurementDefinitionLike {
  return {
    id: 'definition-1',
    slug: 'weight',
    display_name: 'وزن بدن',
    category: 'body',
    value_type: 'single',
    default_unit_code: 'kg',
    ...overrides,
  };
}

describe('progress measurement aggregation units', () => {
  it('pairs normalized values with the normalized unit, not the entered unit', () => {
    const groups = groupRows([measurementRow()]);

    expect(groups).toHaveLength(1);
    expect(groups[0].values.get('value')).toEqual({
      value: 72.5747792,
      unit: 'kg',
      symbol: 'kg',
    });
  });
});

describe('measurement chart strategies for the seeded catalog', () => {
  const registry = new ProgressChartStrategyRegistry();

  it('does not label muscle mass as body weight', () => {
    const muscleMass = definition({
      slug: 'muscle_mass',
      display_name: 'توده عضلانی',
    });
    const strategy = registry.resolve(muscleMass, ['value']);

    expect(strategy.id).toBe('generic');
    expect(strategy.series(muscleMass)).toEqual([
      expect.objectContaining({ label: 'توده عضلانی' }),
    ]);
  });

  it('does not apply the body-temperature reference band to room temperature', () => {
    const roomTemperature = definition({
      slug: 'room-temperature',
      display_name: 'دمای اتاق',
      category: 'lifestyle',
      default_unit_code: 'C',
    });
    const strategy = registry.resolve(roomTemperature, ['value']);

    expect(strategy.id).toBe('temperature');
    expect(strategy.reference?.(roomTemperature)).toBeNull();
  });

  it('keeps the body-temperature reference for body temperature', () => {
    const bodyTemperature = definition({
      slug: 'body-temperature',
      display_name: 'دمای بدن',
      category: 'vitals',
      default_unit_code: 'C',
    });
    const strategy = registry.resolve(bodyTemperature, ['value']);

    expect(strategy.reference?.(bodyTemperature)).toEqual({
      label: 'بازه طبیعی',
      min: 36,
      max: 37.5,
    });
  });

  it('does not apply the resting heart-rate band to sleeping heart rate', () => {
    const sleepingHeartRate = definition({
      slug: 'sleeping-heart-rate',
      display_name: 'ضربان قلب هنگام خواب',
      category: 'cardiovascular',
      default_unit_code: 'bpm',
    });
    const strategy = registry.resolve(sleepingHeartRate, ['value']);

    expect(strategy.id).toBe('heart-rate');
    expect(strategy.reference?.(sleepingHeartRate)).toBeNull();
  });

  it('keeps the resting reference for resting heart rate', () => {
    const restingHeartRate = definition({
      slug: 'resting-heart-rate',
      display_name: 'ضربان قلب در حالت استراحت',
      category: 'cardiovascular',
      default_unit_code: 'bpm',
    });
    const strategy = registry.resolve(restingHeartRate, ['value']);

    expect(strategy.reference?.(restingHeartRate)).toEqual({
      label: 'بازه استراحت',
      min: 60,
      max: 100,
    });
  });
});
