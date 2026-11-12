import { ReminderCoreService } from './reminderCore.service';
import { ReminderScheduleUtil } from '../utils/reminderSchedule.util';
import type { Repository } from 'typeorm';
import type { Reminder } from '../../../entities/reminder/reminder.entity';
import type { ReminderExecution } from '../../../entities/reminder/reminder-execution.entity';
import type { Patient } from '../../../entities/user-profiles/patient.entity';
import type { User } from 'src/entities/auth/user.entity';

/**
 * Which clock a reminder is scheduled on (SET-005 / «منطقهٔ زمانی»).
 *
 * The rule the app relies on: the account's own choice wins for the account's
 * own patient record, a care recipient keeps the zone stored on their profile,
 * and nothing ever falls back to UTC, because UTC would move every dose by
 * hours for an Asia/Tehran user.
 */
function setup(input: {
  patient?: { patient_id: string; timezone: string; user_id?: string | null };
  accountTimezone?: string | null;
}) {
  const patientRepo = {
    findOne: jest.fn().mockResolvedValue(input.patient ?? null),
  };
  const userRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        input.accountTimezone === undefined
          ? null
          : { user_id: 'u1', timezone: input.accountTimezone },
      ),
  };
  const service = new ReminderCoreService(
    {} as Repository<Reminder>,
    {} as Repository<ReminderExecution>,
    patientRepo as unknown as Repository<Patient>,
    userRepo as unknown as Repository<User>,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, patientRepo, userRepo };
}

describe('ReminderCoreService timezone resolution', () => {
  it('prefers an explicit zone from the caller', async () => {
    const { service, patientRepo } = setup({
      patient: { patient_id: 'p1', timezone: 'Asia/Tehran' },
      accountTimezone: 'Europe/Berlin',
    });
    await expect(
      service.resolvePatientTimezone('p1', 'Asia/Karachi'),
    ).resolves.toBe('Asia/Karachi');
    expect(patientRepo.findOne).not.toHaveBeenCalled();
  });

  it('uses the timezone chosen in Settings for the account holder', async () => {
    const { service, userRepo } = setup({
      patient: { patient_id: 'p1', timezone: 'Asia/Tehran', user_id: 'u1' },
      accountTimezone: 'Europe/Berlin',
    });
    await expect(service.resolvePatientTimezone('p1')).resolves.toBe(
      'Europe/Berlin',
    );
    expect(userRepo.findOne).toHaveBeenCalledWith({
      where: { user_id: 'u1' },
      select: ['user_id', 'timezone'],
    });
  });

  it('falls back to the profile when Settings says "follow the device"', async () => {
    const { service } = setup({
      patient: { patient_id: 'p1', timezone: 'Asia/Tehran', user_id: 'u1' },
      accountTimezone: null,
    });
    await expect(service.resolvePatientTimezone('p1')).resolves.toBe(
      'Asia/Tehran',
    );
  });

  it('never lets a caregiver preference move a care recipient', async () => {
    const { service, userRepo } = setup({
      patient: { patient_id: 'p2', timezone: 'Europe/Istanbul', user_id: null },
    });
    await expect(service.resolvePatientTimezone('p2')).resolves.toBe(
      'Europe/Istanbul',
    );
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it('defaults to the product zone instead of UTC', async () => {
    const { service } = setup({});
    await expect(service.resolvePatientTimezone(null)).resolves.toBe(
      'Asia/Tehran',
    );
  });
});

describe('reminder occurrences across a DST transition', () => {
  const daily = { type: 'once_daily', times: ['08:00'] };

  it('keeps the wall-clock time through the spring-forward day', () => {
    // Europe/Berlin jumps 02:00 -> 03:00 on 2026-03-29.
    const days = ReminderScheduleUtil.generateOccurrences(
      daily,
      'Europe/Berlin',
      new Date('2026-03-27T00:00:00Z'),
      new Date('2026-03-31T00:00:00Z'),
    );
    const local = days.map((date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Berlin',
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        hourCycle: 'h23',
      }).format(date),
    );
    // The window ends at 31/03 00:00Z, i.e. before that morning's dose, so the
    // last occurrence inside it is the 30th. What matters is that the wall-clock
    // time never moved, even on the day the offset changed.
    expect(local).toEqual([
      '27/03, 08:00',
      '28/03, 08:00',
      '29/03, 08:00',
      '30/03, 08:00',
    ]);
    const utcHours = days.map((date) => date.getUTCHours());
    expect(utcHours).toEqual([7, 7, 6, 6]); // CET +01:00 then CEST +02:00
  });

  it('computes the next trigger in the account zone, not in UTC', () => {
    const from = new Date('2026-06-15T05:00:00Z'); // 09:30 in Tehran
    const next = ReminderScheduleUtil.calculateNextTrigger(
      daily,
      'Asia/Tehran',
      from,
    );
    expect(next).not.toBeNull();
    const format = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Tehran',
        hourCycle: 'h23',
        ...options,
      }).format(next as Date);
    expect(format({ hour: '2-digit', minute: '2-digit' })).toBe('08:00');
    // Scheduling on a UTC clock would have fired this 3.5 h late (08:00 UTC =
    // 11:30 in Tehran), which is exactly the drift this preference prevents.
    expect(format({ day: '2-digit', month: '2-digit' })).toBe('16/06');
  });
});
