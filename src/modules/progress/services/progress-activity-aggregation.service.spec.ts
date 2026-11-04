import { ActivityMetricType } from '../../activities/enums/activity-metric-type.enum';
import {
  amountLabel,
  buildActivityCharts,
  formatActivityValue,
  type ActivityRow,
} from './progress-activity-aggregation.service';
import type { ResolvedRange } from '../utils/progress.types';

const oneDayRange: ResolvedRange = {
  from: new Date('2026-10-01T00:00:00.000Z'),
  to: new Date('2026-10-01T23:59:59.999Z'),
  from_day_key: '2026-10-01',
  to_day_key: '2026-10-01',
  days: 1,
  range: 'custom',
};

function activityRow(overrides: Partial<ActivityRow>): ActivityRow {
  return {
    log_id: 'log-1',
    plan_id: 'plan-1',
    name: 'فعالیت آزمایشی',
    category: 'آزمایشی',
    metric_type: ActivityMetricType.DURATION,
    value: 30,
    unit: 'دقیقه',
    status: 'COMPLETED',
    logged_at: new Date('2026-10-01T12:00:00.000Z'),
    ...overrides,
  };
}

describe('progress activity aggregation', () => {
  it('labels and formats quantity values with their stored unit', () => {
    expect(amountLabel(ActivityMetricType.QUANTITY)).toBe('مقدار');
    expect(
      formatActivityValue(250, ActivityMetricType.QUANTITY, 'میلی‌لیتر'),
    ).toBe('250 میلی‌لیتر');
  });

  it('converts hour-based duration logs before adding them to the daily minute chart', () => {
    const charts = buildActivityCharts(
      [
        activityRow({ log_id: 'walk', value: 30, unit: 'دقیقه' }),
        activityRow({
          log_id: 'oxygen',
          name: 'اکسیژن‌درمانی',
          value: 2,
          unit: 'ساعت',
        }),
        activityRow({
          log_id: 'water',
          name: 'نوشیدن آب',
          metric_type: ActivityMetricType.QUANTITY,
          value: 250,
          unit: 'میلی‌لیتر',
        }),
      ],
      oneDayRange,
      'UTC',
    );

    expect(charts).toHaveLength(1);
    expect(charts[0]?.series?.[0]?.points).toEqual([
      expect.objectContaining({ day_key: '2026-10-01', value: 150 }),
    ]);
    expect(charts[0]?.series?.[1]?.points).toEqual([
      expect.objectContaining({ day_key: '2026-10-01', value: 3 }),
    ]);
  });

  it('also recognizes the Latin hour units already possible in stored logs', () => {
    const charts = buildActivityCharts(
      [
        activityRow({ log_id: 'cpap', value: 1.5, unit: 'hours' }),
        activityRow({ log_id: 'short', value: 120, unit: 'seconds' }),
      ],
      oneDayRange,
      'UTC',
    );

    expect(charts[0]?.series?.[0]?.points?.[0]?.value).toBe(92);
  });
});
