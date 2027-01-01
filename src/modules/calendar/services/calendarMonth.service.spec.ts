import { BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { QueryBuilder } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { ReminderOccurrenceStatus } from '../../reminder-core/enums/reminder-occurrence-status.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { CalendarMonthService } from './calendarMonth.service';

/**
 * Unit tests for `GET /calendar/month` (contract API-002, TASK-BE-003).
 * Coverage required by the task: month window, timezone, runout marker
 * (including refill_in_progress true), streak values, appointment_days
 * in/out of month, totals and zero division, permission matrix.
 */

type CapturedCall = { method: string; args: unknown[] };

const makeQb = (rows: ReminderOccurrence[]) => {
  const calls: CapturedCall[] = [];
  const qb: Partial<QueryBuilder<ReminderOccurrence>> = {
    where: jest.fn((...args: unknown[]) => {
      calls.push({ method: 'where', args });
      return qb as QueryBuilder<ReminderOccurrence>;
    }),
    andWhere: jest.fn((...args: unknown[]) => {
      calls.push({ method: 'andWhere', args });
      return qb as QueryBuilder<ReminderOccurrence>;
    }),
    orderBy: jest.fn((...args: unknown[]) => {
      calls.push({ method: 'orderBy', args });
      return qb as QueryBuilder<ReminderOccurrence>;
    }),
    getMany: jest.fn(() => Promise.resolve(rows)),
  };
  return { qb: qb as QueryBuilder<ReminderOccurrence>, calls };
};

const occ = (
  dueAtLocal: string,
  timezone: string,
  status: ReminderOccurrenceStatus,
): ReminderOccurrence =>
  ({
    due_at: DateTime.fromISO(dueAtLocal, { zone: timezone })
      .toUTC()
      .toJSDate(),
    status,
  }) as ReminderOccurrence;

describe('CalendarMonthService', () => {
  const TZ = 'Asia/Tehran';
  const actor = { user_id: 'actor-user-id' } as never;
  const patient = {
    patient_id: 'patient-id',
    user_id: 'subject-user-id',
    timezone: TZ,
  };

  let occurrenceQbs: ReturnType<typeof makeQb>[];
  let patientAccessCalls: Array<{
    requestedPatientId?: string;
    permission?: CaregiverPermission;
  }>;
  let patientAccessResult: Record<string, unknown> | Error;
  let patientMedicationFind: jest.Mock;
  let inventoryFind: jest.Mock;
  let transactionCalls: Array<{ sql: string; args: unknown[] }>;
  let appointmentQueryResult: Array<{ day: string }>;
  let service: CalendarMonthService;

  const boot = (patientRow: Record<string, unknown> = patient) => {
    patientAccessResult = patientRow;
    let qbIndex = 0;
    service = new CalendarMonthService(
      {
        createQueryBuilder: jest.fn(
          () => (occurrenceQbs[qbIndex++] ?? makeQb([])).qb,
        ),
      } as never,
      { find: patientMedicationFind } as never,
      { find: inventoryFind } as never,
      { resolvePatientForActor: patientAccessImpl } as never,
      {
        transaction: jest.fn(async (fn: (manager: unknown) => unknown) => {
          const manager = {
            query: jest.fn((sql: string, args?: unknown[]) => {
              transactionCalls.push({ sql, args: args ?? [] });
              if (sql.includes('set_config')) return undefined;
              return appointmentQueryResult;
            }),
          };
          return fn(manager);
        }),
      } as never,
    );
    return service;
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-10T10:00:00Z'));
    occurrenceQbs = [];
    patientAccessCalls = [];
    transactionCalls = [];
    appointmentQueryResult = [];
    patientMedicationFind = jest.fn().mockResolvedValue([
      { patient_medication_id: 'pm-1' },
      { patient_medication_id: 'pm-2' },
    ]);
    inventoryFind = jest.fn().mockResolvedValue([]);
    patientAccessImpl = jest.fn(
      async (_actor: unknown, pid?: string, permission?: CaregiverPermission) => {
        patientAccessCalls.push({ requestedPatientId: pid, permission });
        if (patientAccessResult instanceof Error) throw patientAccessResult;
        return patientAccessResult as never;
      },
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves the subject with BOTH caregiver permissions (decisions a+b)', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    await boot().getMonthForActor(actor, '2027-01', 'requested-patient');
    expect(patientAccessCalls).toEqual([
      {
        requestedPatientId: 'requested-patient',
        permission: CaregiverPermission.MANAGE_REMINDERS,
      },
      {
        requestedPatientId: 'requested-patient',
        permission: CaregiverPermission.VIEW_MEDICATIONS,
      },
    ]);
  });

  it('propagates SUBJECT_ACCESS_DENIED / PERMISSION_REVOKED from resolution', async () => {
    const svc = boot();
    patientAccessResult = Object.assign(new Error('PERMISSION_REVOKED'), {
      status: 403,
    });
    await expect(
      svc.getMonthForActor(actor, '2027-01', 'requested-patient'),
    ).rejects.toThrow('PERMISSION_REVOKED');
  });

  it('rejects an invalid month with 400', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    await expect(
      boot().getMonthForActor(actor, '2027-13'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      boot().getMonthForActor(actor, '202701'),
    ).rejects.toThrow(BadRequestException);
  });

  it('computes the month window in the patient timezone (decision e basis)', async () => {
    // Asia/Tehran = UTC+03:30 → month window edges in UTC.
    occurrenceQbs = [makeQb([]), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    const reportQb = occurrenceQbs[1];
    const fromCall = reportQb.calls.find((c) => c.method === 'andWhere' && String(c.args[0]).includes('due_at >= :from'));
    const toCall = reportQb.calls.find((c) => c.method === 'andWhere' && String(c.args[0]).includes('due_at <= :to'));
    expect((fromCall!.args[1] as Record<string, Date>).from.toISOString()).toBe(
      '2026-12-31T20:30:00.000Z',
    );
    expect((toCall!.args[1] as Record<string, Date>).to.toISOString()).toBe(
      '2027-01-31T20:29:59.999Z',
    );
    expect(result.month).toBe('2027-01');
    expect(result.timezone).toBe(TZ);
  });

  it('uses the stored patient timezone and falls back to Asia/Tehran when empty', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    const istanbul = await boot({ ...patient, timezone: 'Europe/Istanbul' }).getMonthForActor(actor, '2027-01');
    expect(istanbul.timezone).toBe('Europe/Istanbul');
    occurrenceQbs = [makeQb([]), makeQb([])];
    const fallback = await boot({ ...patient, timezone: '' }).getMonthForActor(actor, '2027-01');
    expect(fallback.timezone).toBe('Asia/Tehran');
  });

  it('marks runout days from stored depletion_estimated_at, regardless of refill_in_progress, with the per-day map (decision c)', async () => {
    const jan14Tehran = DateTime.fromISO('2027-01-14T18:00', { zone: TZ }).toJSDate();
    const jan20Tehran = DateTime.fromISO('2027-01-20T09:00', { zone: TZ }).toJSDate();
    const feb01 = DateTime.fromISO('2027-02-01T09:00', { zone: TZ }).toJSDate();
    inventoryFind.mockResolvedValue([
      { patient_medication_id: 'pm-1', depletion_estimated_at: jan14Tehran, refill_in_progress: false },
      { patient_medication_id: 'pm-2', depletion_estimated_at: jan14Tehran, refill_in_progress: true },
      { patient_medication_id: 'pm-1', depletion_estimated_at: jan20Tehran, refill_in_progress: false },
      { patient_medication_id: 'pm-2', depletion_estimated_at: feb01, refill_in_progress: true },
      { patient_medication_id: 'pm-1', depletion_estimated_at: null, refill_in_progress: true },
    ] as MedicationInventory[]);
    occurrenceQbs = [makeQb([]), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.refill_runout_days).toEqual(['2027-01-14', '2027-01-20']);
    expect(result.refill_in_progress).toEqual({
      '2027-01-14': true,
      '2027-01-20': false,
    });
    expect(inventoryFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patient_medication_id: expect.anything() },
      }),
    );
  });

  it('returns no runout markers when the patient has no patient medications', async () => {
    patientMedicationFind.mockResolvedValue([]);
    occurrenceQbs = [makeQb([]), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.refill_runout_days).toEqual([]);
    expect(result.refill_in_progress).toEqual({});
    expect(inventoryFind).not.toHaveBeenCalled();
  });

  it('computes streak values with the /reminders/streak rule (current ends yesterday, longest over history)', async () => {
    // System time: 2027-01-10T10:00Z → Tehran today = 2027-01-10.
    // 01-09 successful (2 completed), 01-08 successful (1), 01-07 missed
    // (breaks), 01-06 + 01-05 successful → current=2, longest=2.
    const past = [
      occ('2027-01-09T08:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-09T12:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-08T09:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-07T09:00', TZ, ReminderOccurrenceStatus.MISSED),
      occ('2027-01-06T09:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-05T09:00', TZ, ReminderOccurrenceStatus.COMPLETED),
    ];
    occurrenceQbs = [makeQb(past), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.streak_days).toEqual({ currentStreak: 2, longestStreak: 2 });
    const streakQb = occurrenceQbs[0];
    const todayCall = streakQb.calls.find((c) => c.method === 'andWhere' && String(c.args[0]).includes('due_at < :today'));
    // today = Tehran-local midnight of 2027-01-10 → 2027-01-09T20:30Z
    expect((todayCall!.args[1] as Record<string, Date>).today.toISOString()).toBe(
      '2027-01-09T20:30:00.000Z',
    );
  });

  it('longestStreak is at least currentStreak and a skipped day is not successful', async () => {
    const past = [
      occ('2027-01-09T08:00', TZ, ReminderOccurrenceStatus.SKIPPED),
      occ('2027-01-08T08:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-07T08:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-06T08:00', TZ, ReminderOccurrenceStatus.COMPLETED),
    ];
    occurrenceQbs = [makeQb(past), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    // yesterday skipped → current 0; run 06–08 → longest 3.
    expect(result.streak_days).toEqual({ currentStreak: 0, longestStreak: 3 });
  });

  it('report buckets by patient-local due_at date with per-day completionRate', async () => {
    const monthOccurrences = [
      occ('2027-01-01T06:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-01T15:00', TZ, ReminderOccurrenceStatus.PENDING),
      occ('2027-01-01T19:00', TZ, ReminderOccurrenceStatus.COMPLETED),
      occ('2027-01-02T07:00', TZ, ReminderOccurrenceStatus.MISSED),
    ];
    occurrenceQbs = [makeQb([]), makeQb(monthOccurrences)];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.report.days).toEqual([
      { date: '2027-01-01', total: 3, completed: 2, skipped: 0, missed: 0, pending: 1, completionRate: (2 / 3) * 100 },
      { date: '2027-01-02', total: 1, completed: 0, skipped: 0, missed: 1, pending: 0, completionRate: 0 },
    ]);
    expect(result.report.totals).toEqual({
      total: 4,
      completed: 2,
      skipped: 0,
      missed: 1,
      pending: 1,
      completionRate: 50,
    });
  });

  it('month totals handle zero division: no occurrences → totals 0 and completionRate 0', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.report.days).toEqual([]);
    expect(result.report.totals).toEqual({
      total: 0,
      completed: 0,
      skipped: 0,
      missed: 0,
      pending: 0,
      completionRate: 0,
    });
  });

  it('appointment_days uses the month-bounded query with /booking/mine visibility (decision e)', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    appointmentQueryResult = [{ day: '2027-01-08' }];
    const result = await boot().getMonthForActor(actor, '2027-01');
    expect(result.appointment_days).toEqual(['2027-01-08']);
    const bookingQuery = transactionCalls.find((c) => !c.sql.includes('set_config'));
    expect(bookingQuery).toBeDefined();
    const [subject, actorId, tz, from, to] = bookingQuery!.args;
    expect(subject).toBe('subject-user-id');
    expect(actorId).toBe('actor-user-id');
    expect(tz).toBe(TZ);
    expect((from as Date).toISOString()).toBe('2026-12-31T20:30:00.000Z');
    expect((to as Date).toISOString()).toBe('2027-01-31T20:29:59.999Z');
    expect(bookingQuery!.sql).toContain('booking.bookings b');
    expect(bookingQuery!.sql).toContain('care_matching.provider_availability_slots');
    // No status filter (PENDING DISCOVERY item 1: same set as /booking/mine).
    expect(bookingQuery!.sql).not.toMatch(/status/i);
  });

  it('appointment_days is empty without querying when the subject patient has no user account', async () => {
    occurrenceQbs = [makeQb([]), makeQb([])];
    const result = await boot({ ...patient, user_id: null }).getMonthForActor(actor, '2027-01');
    expect(result.appointment_days).toEqual([]);
    expect(
      transactionCalls.filter((c) => !c.sql.includes('set_config')),
    ).toHaveLength(0);
  });
});
