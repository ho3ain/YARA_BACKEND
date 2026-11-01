import {
  intervalPlanStartAt,
  planDateOnly,
  planEndAt,
  planStartAt,
} from './planDate.util';
import { medicationPlanDateTransformer } from '../../../entities/medication/medication-plan.entity';

describe('planDateOnly', () => {
  it('keeps ISO date strings on the same calendar day', () => {
    expect(planDateOnly('2026-09-01')).toBe('2026-09-01');
    expect(planDateOnly('2026-09-01T00:00:00.000Z')).toBe('2026-09-01');
  });

  it('keeps UTC-midnight dates on their UTC calendar day', () => {
    expect(planDateOnly(new Date('2026-09-01T00:00:00.000Z'))).toBe(
      '2026-09-01',
    );
  });

  it('keeps local-midnight dates on their local calendar day', () => {
    expect(planDateOnly(new Date(2026, 8, 1))).toBe('2026-09-01');
  });

  it('rejects impossible calendar dates instead of rolling them over', () => {
    expect(planDateOnly('2026-02-30')).toBeUndefined();
    expect(planDateOnly('not-a-date')).toBeUndefined();
  });

  it('persists medication plan dates without a process-timezone shift', () => {
    expect(
      medicationPlanDateTransformer.to(new Date('2026-09-01T00:00:00.000Z')),
    ).toBe('2026-09-01');
    expect(medicationPlanDateTransformer.to(new Date(2026, 8, 1))).toBe(
      '2026-09-01',
    );
    expect(
      medicationPlanDateTransformer.from('2026-09-01')?.toISOString(),
    ).toBe('2026-09-01T00:00:00.000Z');
  });

  it('builds inclusive local schedule bounds', () => {
    expect(planStartAt('2026-09-01')).toBe('2026-09-01T00:00:00');
    expect(planStartAt('2026-09-01', '08:30')).toBe('2026-09-01T08:30:00');
    expect(planEndAt('2026-09-01')).toBe('2026-09-01T23:59:59');
  });
  it('anchors an undated interval to the patient local calendar day and explicit time', () => {
    expect(
      intervalPlanStartAt(
        null,
        '08:30',
        'Asia/Tehran',
        new Date('2026-09-01T22:00:00Z'),
      ),
    ).toBe('2026-09-02T08:30:00');
    expect(() =>
      intervalPlanStartAt('2026-09-01', '25:70', 'Asia/Tehran'),
    ).toThrow();
    expect(() => intervalPlanStartAt(null, '08:30', 'Invalid/Zone')).toThrow();
  });
});
