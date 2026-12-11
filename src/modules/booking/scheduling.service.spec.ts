import { ConflictException, BadRequestException } from '@nestjs/common';
import { DateTime } from 'luxon';
import { SchedulingService } from './scheduling.service';
import type { DataSource } from 'typeorm';

describe('SchedulingService — Schedule Engine & Precedence Rules', () => {
  let service: SchedulingService;
  let mockDataSource: Partial<DataSource>;
  let mockQuery: jest.Mock;

  beforeEach(() => {
    mockQuery = jest.fn();
    mockDataSource = {
      query: mockQuery,
      transaction: jest.fn().mockImplementation(async (cb) => {
        return cb({ query: mockQuery });
      }),
    };
    service = new SchedulingService(mockDataSource as DataSource);
  });

  describe('Weekly Schedule Management', () => {
    it('returns structured weekly schedule with breaks and timezone', async () => {
      mockQuery
        .mockResolvedValueOnce([{ timezone: 'Asia/Tehran' }]) // operational profile
        .mockResolvedValueOnce([
          { window_id: 'w-1', weekday: 0, start_minute: 540, end_minute: 780, modality: 'in_person', active: true },
          { window_id: 'w-2', weekday: 0, start_minute: 960, end_minute: 1200, modality: 'in_person', active: true },
        ]) // windows
        .mockResolvedValueOnce([
          { break_id: 'b-1', weekday: 0, start_minute: 660, end_minute: 720, reason: 'استراحت' },
        ]); // breaks

      const schedule = await service.getWeeklySchedule('provider-100');
      expect(schedule.timezone).toBe('Asia/Tehran');
      expect(schedule.windows).toHaveLength(2);
      expect(schedule.windows[0].start_minute).toBe(540);
      expect(schedule.windows[0].breaks).toHaveLength(1);
      expect(schedule.windows[0].breaks[0].start_minute).toBe(660);
    });

    it('validates invalid shift window (start >= end) and throws BadRequestException', async () => {
      await expect(
        service.updateWeeklySchedule({
          providerUserId: 'provider-100',
          windows: [
            { weekday: 0, start_minute: 1000, end_minute: 900, modality: 'any', active: true },
          ],
          actorUserId: 'admin-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates invalid break range outside shift and throws BadRequestException', async () => {
      await expect(
        service.updateWeeklySchedule({
          providerUserId: 'provider-100',
          windows: [
            {
              weekday: 0,
              start_minute: 540,
              end_minute: 780,
              breaks: [{ start_minute: 800, end_minute: 850, reason: 'out of bounds' }],
            },
          ],
          actorUserId: 'admin-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Daily Schedule Overrides & Precedence', () => {
    it('saves daily override with custom shifts and closed flag', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // table create
        .mockResolvedValueOnce([{ override_id: 'ov-1', override_date: '2026-12-10' }]); // insert

      const res = await service.setDailyOverride({
        providerUserId: 'provider-100',
        overrideDate: '2026-12-10',
        shifts: [{ start_minute: 600, end_minute: 900, modality: 'online' }],
        isClosed: false,
        reason: 'شیفت فوق‌العاده',
        actorUserId: 'provider-100',
      });

      expect(res.override_id).toBe('ov-1');
      expect(res.status).toBe('OVERRIDE_SAVED');
    });

    it('rejects invalid date string for daily override', async () => {
      await expect(
        service.setDailyOverride({
          providerUserId: 'provider-100',
          overrideDate: 'invalid-date-format',
          actorUserId: 'provider-100',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Conflict Preview Detection', () => {
    it('detects conflicting bookings when schedule changes to a holiday/exception', async () => {
      mockQuery.mockResolvedValueOnce([
        {
          booking_id: 'b-1',
          booking_number: 'BK-2026-0001',
          patient_user_id: 'patient-1',
          status: 'CONFIRMED',
          starts_at: '2026-12-05T09:00:00.000Z',
          ends_at: '2026-12-05T09:20:00.000Z',
        },
      ]);

      const preview = await service.previewScheduleConflicts({
        providerUserId: 'provider-100',
        fromDate: '2026-12-01',
        toDate: '2026-12-10',
        proposedException: {
          exception_date: '2026-12-05',
          exception_type: 'HOLIDAY',
          reason: 'تعطیل رسمی',
        },
      });

      expect(preview.hasConflicts).toBe(true);
      expect(preview.conflictCount).toBe(1);
      expect(preview.conflictingBookings[0].booking_id).toBe('b-1');
      expect(preview.conflictingBookings[0].conflict_reason).toContain('2026-12-05');
    });

    it('returns hasConflicts=false when no bookings conflict', async () => {
      mockQuery.mockResolvedValueOnce([]);

      const preview = await service.previewScheduleConflicts({
        providerUserId: 'provider-100',
        fromDate: '2026-12-01',
        toDate: '2026-12-10',
        proposedException: {
          exception_date: '2026-12-05',
          exception_type: 'HOLIDAY',
        },
      });

      expect(preview.hasConflicts).toBe(false);
      expect(preview.conflictCount).toBe(0);
    });
  });

  describe('Slot Generation Engine', () => {
    it('generates slots considering daily overrides and weekly windows', async () => {
      mockQuery
        .mockResolvedValueOnce([{ service_type_id: 'st-1' }]) // serviceTypeId
        .mockResolvedValueOnce([
          {
            duration_minutes: 20,
            buffer_before_minutes: 0,
            buffer_after_minutes: 0,
            capacity: 1,
            hold_ttl_minutes: 10,
            payment_timing: 'prepayment',
            version: 1,
            active: true,
            validation_status: 'validated',
            approval_status: 'product_approved',
            effective_from: null,
          },
        ]) // policy
        .mockResolvedValueOnce([{ timezone: 'Asia/Tehran' }]) // timezone
        .mockResolvedValueOnce([
          { weekday: 0, start_minute: 540, end_minute: 600, modality: 'in_person' },
        ]) // windows (09:00 - 10:00 -> 3 slots: 09:00, 09:20, 09:40)
        .mockResolvedValueOnce([]) // exceptions
        .mockResolvedValueOnce([]) // daily overrides
        .mockResolvedValueOnce([]) // breaks
        .mockResolvedValue([
          {
            slot_id: 'slot-generated',
            provider_user_id: 'provider-100',
            starts_at: '2026-12-06T05:30:00.000Z',
            ends_at: '2026-12-06T05:50:00.000Z',
            status: 'AVAILABLE',
            capacity_total: 1,
            capacity_reserved: 0,
          },
        ]); // slot insert return

      const futureSunday = DateTime.now().plus({ weeks: 2 }).startOf('week').minus({ days: 1 }).toISODate()!;
      const result = await service.generateSlots({
        providerUserId: 'provider-100',
        fromDate: futureSunday,
        days: 1,
      });

      expect(result.slots.length).toBeGreaterThanOrEqual(1);
    });
  });
});
