import { Patient } from '../../../entities/user-profiles/patient.entity';
import type { ResolvedRange } from '../utils/progress.types';
import {
  ProgressSymptomAggregationService,
  SymptomRow,
  buildSymptomCharts,
} from './progress-symptom-aggregation.service';

const range: ResolvedRange = {
  from: new Date('2026-10-29T00:00:00.000Z'),
  to: new Date('2026-10-29T23:59:59.999Z'),
  from_day_key: '2026-10-29',
  to_day_key: '2026-10-29',
  days: 1,
  range: 'custom',
};

function row(patch: Partial<SymptomRow>): SymptomRow {
  return {
    log_id: 'log-1',
    patient_id: 'patient-1',
    logged_at: '2026-10-29T08:30:00.000Z',
    log_day: '2026-10-29',
    timezone: 'UTC',
    mood_score: null,
    note: null,
    symptom_id: null,
    symptom_name: null,
    severity: null,
    ...patch,
  };
}

function serviceForRows(rows: SymptomRow[]) {
  const queryBuilder: any = {
    leftJoin: jest.fn(() => queryBuilder),
    where: jest.fn(() => queryBuilder),
    andWhere: jest.fn(() => queryBuilder),
    select: jest.fn(() => queryBuilder),
    orderBy: jest.fn(() => queryBuilder),
    limit: jest.fn(() => queryBuilder),
    getRawMany: jest.fn(async () => rows),
  };
  return new ProgressSymptomAggregationService({
    createQueryBuilder: jest.fn(() => queryBuilder),
  } as any);
}

const patient = {
  patient_id: 'patient-1',
  timezone: 'UTC',
} as unknown as Patient;

describe('ProgressSymptomAggregationService — missing Mood & Symptoms data', () => {
  it('does not present an unrecorded severity as 0/10', async () => {
    const service = serviceForRows([
      row({
        symptom_id: 's1',
        symptom_name: 'سردرد',
        severity: null,
      }),
    ]);

    const result = await service.aggregate(patient, range);
    const event = result.days[0].events[0];

    expect(event.fields).toEqual([
      {
        key: 'symptoms',
        label: 'علامت',
        value: 'سردرد',
        tone: 'neutral',
      },
    ]);
  });

  it('does not call an entry with neither mood nor symptoms a mood entry', async () => {
    const service = serviceForRows([row({ note: 'یادداشت' })]);

    const result = await service.aggregate(patient, range);
    const event = result.days[0].events[0];

    expect(event.kind).toBe('symptom_log');
    expect(event.title).toBe('ثبت وضعیت');
    expect(event.fields).toEqual([]);
    expect(event.note).toBe('یادداشت');
  });

  it('excludes unrecorded severities from the severity distribution instead of averaging zero', () => {
    const charts = buildSymptomCharts(
      [
        row({ symptom_id: 's1', symptom_name: 'سردرد', severity: null }),
        row({
          log_id: 'log-2',
          symptom_id: 's1',
          symptom_name: 'سردرد',
          severity: 8,
        }),
        row({
          log_id: 'log-3',
          symptom_id: 's2',
          symptom_name: 'تهوع',
          severity: null,
        }),
      ],
      range,
      'UTC',
    );

    const distribution = charts.find(
      (chart) => chart.id === 'symptom_severity_distribution',
    );
    expect(distribution?.values).toEqual([
      expect.objectContaining({ key: 's1', value: 8 }),
    ]);
    expect(distribution?.summary.value).toBe(8);
  });

  it('keeps a day with no recorded mood as a null trend point', () => {
    const charts = buildSymptomCharts(
      [row({ mood_score: null })],
      range,
      'UTC',
    );
    const moodChart = charts.find((chart) => chart.id === 'symptom_mood_trend');

    expect(moodChart?.summary.value).toBeNull();
    expect(moodChart?.series?.[0].points).toEqual([
      { day_key: '2026-10-29', value: null },
    ]);
  });
});
