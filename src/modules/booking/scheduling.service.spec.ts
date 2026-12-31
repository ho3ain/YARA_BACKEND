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
        .mockResolvedValueOnce([{ modality: 'in_person' }]) // authorized service modality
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
        serviceTypeKey: 'in_person_visit',
        fromDate: futureSunday,
        days: 1,
      });

      expect(result.slots.length).toBeGreaterThanOrEqual(1);
    });

    it('requires an explicit service instead of defaulting to text consultation', async () => {
      await expect(
        service.generateSlots({ providerUserId: 'provider-100' }),
      ).rejects.toMatchObject({ message: 'SERVICE_TYPE_REQUIRED' });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('does not invent shifts when no configured window matches the service', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('req.consultation_mode AS modality')) {
          return [{ modality: 'in_person' }];
        }
        if (sql.includes('SELECT service_type_id FROM service_case.service_types')) {
          return [{ service_type_id: 'st-1' }];
        }
        if (sql.includes('FROM booking.service_scheduling_policies')) {
          return [{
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
          }];
        }
        if (sql.includes('provider_operational_profiles')) {
          return [{ timezone: 'Asia/Tehran' }];
        }
        return [];
      });
      const futureSunday = DateTime.now().plus({ weeks: 2 }).startOf('week').minus({ days: 1 }).toISODate()!;
      const result = await service.generateSlots({
        providerUserId: 'provider-100',
        serviceTypeKey: 'in_person_visit',
        fromDate: futureSunday,
        days: 1,
      });
      expect(result).toEqual({ generated: 0, slots: [] });
      expect(mockQuery).not.toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO care_matching.provider_availability_slots'),
        expect.anything(),
      );
    });
  });

  describe('Authoritative availability and service catalog', () => {
    it('leaves price and ambiguous location unknown when configuration is missing', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('provider_operational_profiles')) {
          return [{ timezone: 'Asia/Tehran' }];
        }
        if (sql.includes('schedule_discount_rules')) return [];
        if (sql.trim().startsWith('UPDATE')) return [];
        if (sql.includes('req.consultation_mode AS modality')) {
          return [{ modality: 'in_person' }];
        }
        if (sql.includes('FROM care_matching.provider_availability_slots')) {
          return [
            {
              slot_id: 'slot-1',
              provider_user_id: 'provider-100',
              starts_at: '2027-01-01T06:00:00.000Z',
              ends_at: '2027-01-01T06:30:00.000Z',
              modality: 'in_person',
              capacity_total: 1,
              effective_reserved: 0,
              raw_status: 'AVAILABLE',
            },
          ];
        }
        if (sql.includes('FROM service_case.pricing_configs')) return [];
        return [];
      });

      const slots = await service.listAvailability({
        providerUserId: 'provider-100',
        serviceTypeKey: 'in_person_visit',
      });

      expect(slots).toHaveLength(1);
      expect(slots[0]).toMatchObject({
        base_price_minor: null,
        original_price_minor: null,
        final_price_minor: null,
        discount_amount_minor: null,
        location_id: null,
        location_title: null,
        location_address: null,
        modality: 'in_person',
      });
      const pricingCall = mockQuery.mock.calls.find(([sql]) =>
        sql.includes('FROM service_case.pricing_configs'),
      );
      expect(pricingCall?.[0]).toContain('st.active = true');
      expect(pricingCall?.[0]).toContain("st.approval_status = 'product_approved'");
      expect(pricingCall?.[0]).toContain("pc.validation_status = 'validated'");
      expect(pricingCall?.[0]).toContain("pc.approval_status = 'product_approved'");
      expect(pricingCall?.[1][0]).toBe('in_person_visit');
    });

    it('uses provider-local slot time for availability discount pricing', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('provider_operational_profiles')) {
          return [{ timezone: 'Asia/Tehran' }];
        }
        if (sql.includes('schedule_discount_rules')) {
          return [{
            discount_type: 'PERCENTAGE',
            value_bps: 1000,
            amount_minor: null,
            badge_label: 'Saturday morning',
            days_of_week: [6],
            start_time: '00:00',
            end_time: '01:00',
            starts_at: null,
            ends_at: null,
          }];
        }
        if (sql.trim().startsWith('UPDATE')) return [];
        if (sql.includes('req.consultation_mode AS modality')) {
          return [{ modality: 'in_person' }];
        }
        if (sql.includes('FROM care_matching.provider_availability_slots')) {
          return [{
            slot_id: 'slot-timezone',
            provider_user_id: 'provider-100',
            starts_at: '2027-01-01T21:00:00.000Z',
            ends_at: '2027-01-01T21:30:00.000Z',
            modality: 'in_person',
            service_type_key: 'in_person_visit',
            capacity_total: 1,
            effective_reserved: 0,
            raw_status: 'AVAILABLE',
          }];
        }
        if (sql.includes('FROM service_case.pricing_configs')) {
          return [{ amount_minor: 100000 }];
        }
        return [];
      });

      const slots = await service.listAvailability({
        providerUserId: 'provider-100',
        serviceTypeKey: 'in_person_visit',
      });

      expect(slots).toHaveLength(1);
      expect(slots[0]).toMatchObject({
        base_price_minor: 100000,
        discount_amount_minor: 10000,
        final_price_minor: 90000,
        discount_badge: 'Saturday morning',
        has_discount: true,
      });
    });

    it('hides an ambiguous in-person slot even without a modality filter', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('provider_operational_profiles')) {
          return [{ timezone: 'Asia/Tehran' }];
        }
        if (sql.includes('schedule_discount_rules')) return [];
        if (sql.trim().startsWith('UPDATE')) return [];
        if (sql.includes('FROM care_matching.provider_availability_slots')) {
          return [
            {
              slot_id: 'slot-ambiguous',
              provider_user_id: 'provider-100',
              starts_at: '2027-01-01T06:00:00.000Z',
              ends_at: '2027-01-01T06:30:00.000Z',
              modality: 'in_person',
              service_type_key: 'in_person_visit',
              slot_location_id: null,
              active_location_count: 2,
              location_id: null,
              location_title: null,
              location_address: null,
              capacity_total: 1,
              effective_reserved: 0,
              raw_status: 'AVAILABLE',
            },
          ];
        }
        return [];
      });

      await expect(
        service.listAvailability({ providerUserId: 'provider-100' }),
      ).resolves.toEqual([]);
    });

    it('loads only authorized provider services from their owning tables', async () => {
      mockQuery.mockResolvedValue([
        {
          service_type_key: 'in_person_visit',
          title: 'Authorized visit',
          duration_minutes: 30,
          modality: 'in_person',
          buffer_after_minutes: 10,
          hold_ttl_minutes: 15,
          price_amount_minor: '3500000',
          currency: 'IRR',
        },
      ]);

      const services = await service.getServiceCatalogForProvider('provider-100');

      expect(services).toEqual([
        {
          service_type_key: 'in_person_visit',
          title: 'Authorized visit',
          duration_minutes: 30,
          buffer_after_minutes: 10,
          price_amount_minor: 3500000,
          currency: 'IRR',
          hold_ttl_minutes: 15,
          modality: 'in_person',
        },
      ]);
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('provider_service_authorizations'),
        ['provider-100'],
      );
      expect(mockQuery.mock.calls[0][0]).toContain(
        'user_profiles.provider_is_eligible',
      );
    });
  });
});
