import { BadRequestException } from '@nestjs/common';
import {
  ReminderIntervalUnit,
  ReminderScheduleType,
  normalizeReminderSchedule,
} from './reminder-schedule.contract';
import { ReminderScheduleUtil } from '../utils/reminderSchedule.util';

const now = new Date('2026-08-23T07:00:00Z');

describe('canonical Reminder schedule contract', () => {
  it.each([
    [{ type: 'daily', hour: 8 }, ReminderScheduleType.ONCE_DAILY],
    [
      { type: 'daily', times: ['08:00', '20:00'] },
      ReminderScheduleType.MULTIPLE_TIMES_DAILY,
    ],
    [
      { type: 'weekly', specific_days: ['Mon'], times: ['08:00'] },
      ReminderScheduleType.SPECIFIC_DAYS,
    ],
    [{ type: 'every_x_days', every_x_days: 2 }, ReminderScheduleType.INTERVAL],
    [{ type: 'once' }, ReminderScheduleType.ONE_TIME],
    [{ type: 'as_needed' }, ReminderScheduleType.AS_NEEDED],
  ] as const)('normalizes legacy schedule %#', (input, expected) => {
    expect(normalizeReminderSchedule({ ...input }, now).type).toBe(expected);
  });

  it('normalizes legacy interval minutes', () => {
    expect(
      normalizeReminderSchedule({ type: 'interval', minutes: 90 }, now),
    ).toEqual(
      expect.objectContaining({
        interval_count: 90,
        interval_unit: ReminderIntervalUnit.MINUTE,
      }),
    );
  });

  it.each([
    { type: 'daily' },
    { type: 'interval' },
    { type: 'weekly', times: ['08:00'] },
    { type: 'cyclic', cycle_on_days: 7, times: ['08:00'] },
    { type: 'unknown' },
  ])('rejects invalid schedule %#', (input) => {
    expect(() => normalizeReminderSchedule(input, now)).toThrow(
      BadRequestException,
    );
  });

  it('honors explicit start_date/end_date aliases as inclusive local days', () => {
    const schedule = normalizeReminderSchedule(
      {
        type: 'daily',
        times: ['08:00'],
        start_date: '2026-09-10',
        end_date: '2026-09-12',
      },
      now,
    );

    expect(schedule.start_at).toBe('2026-09-10T00:00:00');
    expect(schedule.end_at).toBe('2026-09-12T23:59:59');
    expect(
      ReminderScheduleUtil.generateOccurrences(
        schedule,
        'Asia/Tehran',
        new Date('2026-09-01T00:00:00Z'),
        new Date('2026-09-15T23:59:59Z'),
      ).map((date) => date.toISOString()),
    ).toEqual([
      '2026-09-10T04:30:00.000Z',
      '2026-09-11T04:30:00.000Z',
      '2026-09-12T04:30:00.000Z',
    ]);
  });

  it('persists and expands canonical daily occurrences', () => {
    const schedule = normalizeReminderSchedule({ type: 'daily', hour: 8 }, now);
    expect(
      ReminderScheduleUtil.generateOccurrences(
        schedule,
        'UTC',
        now,
        new Date('2026-08-24T09:00:00Z'),
      ),
    ).toEqual([
      new Date('2026-08-23T08:00:00Z'),
      new Date('2026-08-24T08:00:00Z'),
    ]);
  });
});
