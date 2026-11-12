import { ScheduleResolverService } from './schedule-resolver.service';
import { ScheduleType } from '../enums/schedule-type.enum';

/**
 * Tests the canonical schedule resolution for RoutineItems (ROU-004).
 *
 * The actual RoutineModule delegates scheduling to Reminder Core
 * via ReminderSyncService. ScheduleResolverService is the helper
 * that turns a schedule config + base date into Date instances.
 * It is the only piece of schedule logic in the Routine domain.
 */
describe('ScheduleResolverService (ROU-004)', () => {
  const r = new ScheduleResolverService();

  it('FIXED_TIME returns one Date with hour/minute from config', () => {
    const out = r.resolve(
      ScheduleType.FIXED_TIME,
      { time: '08:30' },
      new Date('2026-08-24T00:00:00Z'),
    );
    expect(out).toHaveLength(1);
    expect(out[0].getHours()).toBe(8);
    expect(out[0].getMinutes()).toBe(30);
  });

  it('INTERVAL returns floor(24/every_hours) entries', () => {
    const out = r.resolve(
      ScheduleType.INTERVAL,
      { every_hours: 6 },
      new Date('2026-08-24T00:00:00Z'),
    );
    expect(out).toHaveLength(4);
  });

  it('RELATIVE returns a single Date offset from 12:00', () => {
    const out = r.resolve(
      ScheduleType.RELATIVE,
      { offset_minutes: 30 },
      new Date('2026-08-24T00:00:00Z'),
    );
    expect(out).toHaveLength(1);
    expect(out[0].getHours()).toBe(12);
    expect(out[0].getMinutes()).toBe(30);
  });

  it('unknown schedule_type returns empty array (no parallel scheduler)', () => {
    const out = r.resolve('unknown' as any, {}, new Date());
    expect(out).toEqual([]);
  });
});
