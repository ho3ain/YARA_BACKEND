import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BookingService } from './booking.service';
import type { DataSource } from 'typeorm';
import type { PricingService } from './pricing.service';
import type { SchedulingService } from './scheduling.service';
import type { RlsContextService } from '../security/services/rls-context.service';

describe('BookingService — Core Lifecycle, Concurrency & Operations', () => {
  let service: BookingService;
  let mockDataSource: Partial<DataSource>;
  let mockPricing: Partial<PricingService>;
  let mockScheduling: Partial<SchedulingService>;
  let mockRls: Partial<RlsContextService>;
  let mockQuery: jest.Mock;

  beforeEach(() => {
    mockQuery = jest.fn();
    mockDataSource = {
      query: mockQuery,
      transaction: jest.fn().mockImplementation(async (cb) => {
        return cb({ query: mockQuery });
      }),
    };
    mockPricing = {
      buildSnapshot: jest.fn().mockResolvedValue({
        snapshot: { base_amount_minor: 500000, final_amount_minor: 500000 },
      }),
    };
    mockScheduling = {
      activeSchedulingPolicy: jest.fn().mockResolvedValue({
        hold_ttl_minutes: 10,
        capacity: 1,
      }),
    };
    mockRls = {
      withService: jest.fn().mockResolvedValue([{ eligible: true }]),
    };

    service = new BookingService(
      mockDataSource as DataSource,
      mockPricing as PricingService,
      mockScheduling as SchedulingService,
      mockRls as RlsContextService,
    );
  });

  describe('createHold', () => {
    it('creates a hold with atomic slot lock and 10-minute hold expiration', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([]) // check existing idempotency
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce([
          {
            slot_id: 'slot-1',
            provider_user_id: 'provider-1',
            service_type_key: 'text_consultation',
            status: 'AVAILABLE',
            starts_at: new Date(Date.now() + 3600000).toISOString(),
            capacity_total: 1,
            capacity_reserved: 0,
          },
        ]) // slot for update
        .mockResolvedValueOnce([]) // existingActiveUserHold
        .mockResolvedValueOnce([{ active_count: 0 }]) // activeHoldRows
        .mockResolvedValueOnce([]) // update slot capacity
        .mockResolvedValueOnce([]) // exception check
        .mockResolvedValueOnce([]) // double booking conflict check
        .mockResolvedValueOnce([]) // approved hold TTL policy
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            booking_number: 'BK-2026-ABCD',
            patient_user_id: 'patient-1',
            provider_user_id: 'provider-1',
            service_type_key: 'text_consultation',
            slot_id: 'slot-1',
            status: 'HELD',
            hold_expires_at: new Date(Date.now() + 600000).toISOString(),
            version: 1,
          },
        ]) // insert booking
        .mockResolvedValueOnce([{ reservation_id: 'res-1' }]) // insert slot reservation
        .mockResolvedValueOnce([]) // update booking with slot_reservation_id
        .mockResolvedValueOnce([]) // update slot capacity
        .mockResolvedValueOnce([]) // record event
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            booking_number: 'BK-2026-ABCD',
            patient_user_id: 'patient-1',
            provider_user_id: 'provider-1',
            service_type_key: 'text_consultation',
            slot_id: 'slot-1',
            status: 'HELD',
            hold_expires_at: new Date(Date.now() + 600000).toISOString(),
            version: 1,
          },
        ]); // load fresh

      const result = await service.createHold({
        patientUserId: 'patient-1',
        providerUserId: 'provider-1',
        slotId: 'slot-1',
        serviceTypeKey: 'text_consultation',
        idempotencyKey: 'idem-test-key-1',
      });

      expect(result.status).toBe('HELD');
      expect(result.booking_id).toBe('b-1');
    });

    it('rejects slot with exceeded capacity', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([]) // idempotency
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce([
          {
            slot_id: 'slot-1',
            provider_user_id: 'provider-1',
            service_type_key: 'text_consultation',
            status: 'AVAILABLE',
            starts_at: new Date(Date.now() + 3600000).toISOString(),
            capacity_total: 1,
            capacity_reserved: 1, // Full!
          },
        ])
        .mockResolvedValueOnce([]) // existingActiveUserHold
        .mockResolvedValueOnce([{ active_count: 1 }]) // activeHoldRows (full)
        .mockResolvedValueOnce([]); // update slot capacity

      await expect(
        service.createHold({
          patientUserId: 'patient-1',
          providerUserId: 'provider-1',
          slotId: 'slot-1',
          serviceTypeKey: 'text_consultation',
          idempotencyKey: 'idem-test-key-2',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects an ineligible UUID provider without a legacy fallback', async () => {
      mockRls.withService = jest.fn().mockResolvedValue([{ allowed: false }]);

      await expect(
        service.createHold({
          actorUserId: '11111111-1111-4111-8111-111111111111',
          patientUserId: '11111111-1111-4111-8111-111111111111',
          providerUserId: '22222222-2222-4222-8222-222222222222',
          slotId: '33333333-3333-4333-8333-333333333333',
          serviceTypeKey: 'text_consultation',
          idempotencyKey: 'idem-ineligible-provider',
        }),
      ).rejects.toMatchObject({ message: 'PROVIDER_NOT_ELIGIBLE' });
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('requires explicit legal representation for a new patient even for the account owner', async () => {
      mockRls.withService = jest.fn().mockResolvedValue([{ allowed: true, modality: 'text' }]);
      mockQuery.mockResolvedValueOnce([]); // set_config

      await expect(
        service.createHold({
          actorUserId: '11111111-1111-4111-8111-111111111111',
          patientUserId: '11111111-1111-4111-8111-111111111111',
          providerUserId: '22222222-2222-4222-8222-222222222222',
          slotId: '33333333-3333-4333-8333-333333333333',
          serviceTypeKey: 'text_consultation',
          idempotencyKey: 'idem-new-patient-ack',
          subjectMode: 'new',
          newPatientDetails: {
            full_name: 'بیمار جدید',
            guardian_relationship: 'والد',
          },
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('LEGAL_REPRESENTATION_AFFIRMATION_REQUIRED'),
      });
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('Direct Booking & Overbooking', () => {
    it('creates direct confirmed booking with overbooking flag and reason', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([]) // idempotency check
        .mockResolvedValueOnce([
          {
            booking_id: 'b-direct',
            booking_number: 'BK-2026-DIR1',
            patient_user_id: 'patient-1',
            provider_user_id: 'provider-1',
            service_type_key: 'in_person',
            status: 'CONFIRMED',
            version: 1,
          },
        ]) // insert booking
        .mockResolvedValueOnce([]); // record event

      const result = await service.createDirectBooking({
        patientUserId: 'patient-1',
        providerUserId: 'provider-1',
        serviceTypeKey: 'in_person',
        overbooking: true,
        overbookingReason: 'نوبت اورژانسی با دستور مستقیم پزشک',
        actorUserId: 'admin-1',
        actorRole: 'admin',
      });

      expect(result.status).toBe('CONFIRMED');
      expect(result.booking_id).toBe('b-direct');
    });

    const providerId = '22222222-2222-4222-8222-222222222222';
    const staffId = '33333333-3333-4333-8333-333333333333';
    const patientId = '44444444-4444-4444-8444-444444444444';
    const slotId = '55555555-5555-4555-8555-555555555555';

    function mockDirectBookingQueries(options: {
      delegation?: Array<Record<string, unknown>>;
      slotModality?: string;
      activeCount?: number;
      locationCount?: number;
    } = {}) {
      mockRls.withService = jest.fn().mockResolvedValue([
        { allowed: true, modality: 'in_person' },
      ]);
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('staff_delegations')) {
          return options.delegation ?? [{ delegation_id: 'delegation-1' }];
        }
        if (sql.includes('SELECT * FROM booking.bookings')) return [];
        if (sql.includes('booking.provider_locations')) {
          return [{ count: options.locationCount ?? 0 }];
        }
        if (sql.includes('provider_availability_slots') && sql.includes('FOR UPDATE')) {
          return [{
            slot_id: slotId,
            provider_user_id: providerId,
            service_type_key: 'in_person_visit',
            status: 'AVAILABLE',
            starts_at: new Date(Date.now() + 3600000).toISOString(),
            ends_at: new Date(Date.now() + 7200000).toISOString(),
            capacity_total: 1,
            capacity_reserved: options.activeCount ?? 0,
            modality: options.slotModality ?? 'in_person',
          }];
        }
        if (sql.includes('active_count')) {
          return [{ active_count: options.activeCount ?? 0 }];
        }
        if (sql.includes('INSERT INTO booking.bookings')) {
          return [{
            booking_id: 'b-direct-uuid',
            booking_number: 'BK-DIRECT-UUID',
            patient_user_id: patientId,
            provider_user_id: providerId,
            service_type_key: 'in_person_visit',
            status: 'CONFIRMED',
            version: 1,
          }];
        }
        return [];
      });
    }

    it('rejects an unauthorized exact service before opening a transaction', async () => {
      mockRls.withService = jest.fn().mockResolvedValue([]);
      await expect(
        service.createDirectBooking({
          patientUserId: patientId,
          providerUserId: providerId,
          slotId,
          serviceTypeKey: 'in_person_visit',
          actorUserId: '11111111-1111-4111-8111-111111111111',
          actorRole: 'admin',
        }),
      ).rejects.toMatchObject({ message: 'PROVIDER_SERVICE_NOT_AUTHORIZED' });
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('requires manage_appointments for staff direct booking', async () => {
      mockDirectBookingQueries({ delegation: [] });
      await expect(
        service.createDirectBooking({
          patientUserId: patientId,
          providerUserId: providerId,
          slotId,
          serviceTypeKey: 'in_person_visit',
          actorUserId: staffId,
          actorRole: 'provider',
        }),
      ).rejects.toMatchObject({ message: 'DIRECT_BOOKING_PERMISSION_REQUIRED' });
      const delegationCall = mockQuery.mock.calls.find(([sql]) =>
        sql.includes('staff_delegations'),
      );
      expect(delegationCall?.[1][2]).toBe('manage_appointments');
    });

    it('rejects a slot whose modality differs from the authorized service', async () => {
      mockDirectBookingQueries({ slotModality: 'online' });
      await expect(
        service.createDirectBooking({
          patientUserId: patientId,
          providerUserId: providerId,
          slotId,
          serviceTypeKey: 'in_person_visit',
          actorUserId: '11111111-1111-4111-8111-111111111111',
          actorRole: 'admin',
        }),
      ).rejects.toMatchObject({ message: 'SLOT_SERVICE_MODALITY_MISMATCH' });
    });

    it('requires a slot with an explicit location for manual in-person booking with multiple clinics', async () => {
      mockDirectBookingQueries({ locationCount: 2 });
      await expect(
        service.createDirectBooking({
          patientUserId: patientId,
          providerUserId: providerId,
          serviceTypeKey: 'in_person_visit',
          actorUserId: '11111111-1111-4111-8111-111111111111',
          actorRole: 'admin',
        }),
      ).rejects.toMatchObject({ message: 'PROVIDER_LOCATION_REQUIRED' });
      expect(mockPricing.buildSnapshot).not.toHaveBeenCalled();
    });

    it('uses the selected slot when building direct-booking pricing', async () => {
      mockDirectBookingQueries();
      await service.createDirectBooking({
        patientUserId: patientId,
        providerUserId: providerId,
        slotId,
        serviceTypeKey: 'in_person_visit',
        actorUserId: '11111111-1111-4111-8111-111111111111',
        actorRole: 'admin',
      });
      expect(mockPricing.buildSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ slotId }),
      );
    });

    it('requires overbooking permission and permits an explicitly authorized full slot', async () => {
      mockDirectBookingQueries({ activeCount: 1 });
      const result = await service.createDirectBooking({
        patientUserId: patientId,
        providerUserId: providerId,
        slotId,
        serviceTypeKey: 'in_person_visit',
        overbooking: true,
        overbookingReason: 'emergency',
        actorUserId: staffId,
        actorRole: 'provider',
      });
      expect(result.status).toBe('CONFIRMED');
      const delegationCall = mockQuery.mock.calls.find(([sql]) =>
        sql.includes('staff_delegations'),
      );
      expect(delegationCall?.[1][2]).toBe('overbooking');
    });
  });

  describe('Confirm & Reject Lifecycle', () => {
    it('confirms a held booking by system or provider', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            status: 'HELD',
            patient_user_id: 'patient-1',
            provider_user_id: 'provider-1',
          },
        ]) // loadBooking
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            status: 'CONFIRMED',
            version: 2,
          },
        ]) // update
        .mockResolvedValueOnce([]); // recordEvent

      const result = await service.confirm({
        bookingId: 'b-1',
        actorUserId: 'provider-1',
        actorRole: 'provider',
      });

      expect(result.status).toBe('CONFIRMED');
    });

    it('rejects a pending booking and releases slot capacity', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            status: 'PENDING_CONFIRMATION',
            slot_id: 'slot-1',
            patient_user_id: 'patient-1',
            provider_user_id: 'provider-1',
          },
        ]) // loadBooking
        .mockResolvedValueOnce([
          {
            booking_id: 'b-1',
            status: 'REJECTED',
            version: 2,
          },
        ]) // update
        .mockResolvedValueOnce([]) // recordEvent
        .mockResolvedValueOnce([]); // update slot capacity release

      const result = await service.reject({
        bookingId: 'b-1',
        actorUserId: 'provider-1',
        actorRole: 'provider',
        reason: 'عدم تطابق با شرایط خدمت',
      });

      expect(result.status).toBe('REJECTED');
    });
  });

  describe('Waitlist Subsystem', () => {
    it('allows patient to join waitlist with preferences', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([]) // table create
        .mockResolvedValueOnce([{ waitlist_id: 'wl-1', status: 'ACTIVE' }]);

      const res = await service.joinWaitlist({
        patientUserId: 'patient-1',
        providerUserId: 'provider-1',
        preferredDateFrom: '2026-12-01',
        preferredDateTo: '2026-12-05',
        preferredTimeOfDay: 'morning',
      });

      expect(res.waitlist_id).toBe('wl-1');
      expect(res.status).toBe('ACTIVE');
    });

    it('processes released capacity and matches active waitlist patient', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([{ starts_at: '2026-12-02T09:00:00.000Z' }]) // slot date
        .mockResolvedValueOnce([{ waitlist_id: 'wl-1' }]) // matched candidate
        .mockResolvedValueOnce([]); // update waitlist status to OFFERED

      const res = await service.processWaitlistRelease('provider-1', 'slot-1');
      expect(res.matched).toBe(true);
      expect(res.offered_waitlist_id).toBe('wl-1');
    });
  });

  describe('Staff Delegation', () => {
    it('delegates secretary access with permissions', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([]) // table create
        .mockResolvedValueOnce([{ delegation_id: 'del-1' }]);

      const res = await service.delegateStaff({
        providerUserId: 'provider-1',
        staffUserId: 'secretary-1',
        permissions: ['view_calendar', 'manage_appointments'],
        actorUserId: 'provider-1',
      });

      expect(res.delegation_id).toBe('del-1');
      expect(res.status).toBe('ACTIVE');
    });
  });

  describe('Attendance authorization', () => {
    const booking = {
      booking_id: 'b-attendance',
      patient_user_id: 'patient-1',
      provider_user_id: 'provider-1',
    };

    const mockAttendanceQueries = () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('SELECT * FROM booking.bookings')) return [booking];
        if (sql.includes('INSERT INTO booking.attendance_events')) {
          return [{ attendance_id: 'attendance-1' }];
        }
        return [];
      });
    };

    it.each([
      ['admin', 'admin-1'],
      ['super_admin', 'admin-1'],
      ['doctor', 'provider-1'],
      ['pharmacist', 'provider-1'],
      ['patient', 'patient-1'],
    ])('allows the owning %s actor', async (actorRole, actorUserId) => {
      mockAttendanceQueries();
      await expect(
        service.recordAttendance({
          bookingId: booking.booking_id,
          eventType: 'PATIENT_JOINED',
          actorUserId,
          actorRole,
        }),
      ).resolves.toEqual({ attendance_id: 'attendance-1' });
    });

    it.each([
      ['doctor', 'other-provider'],
      ['patient', 'other-patient'],
      ['caregiver', 'patient-1'],
    ])('rejects an unauthorized %s actor', async (actorRole, actorUserId) => {
      mockAttendanceQueries();
      await expect(
        service.recordAttendance({
          bookingId: booking.booking_id,
          eventType: 'PATIENT_JOINED',
          actorUserId,
          actorRole,
        }),
      ).rejects.toMatchObject({ message: 'BOOKING_NOT_OWNED' });
    });
  });

  describe('Waitlist claiming', () => {
    const waitlistId = '11111111-1111-4111-8111-111111111111';
    const patientId = '22222222-2222-4222-8222-222222222222';
    const providerId = '33333333-3333-4333-8333-333333333333';
    const slotId = '44444444-4444-4444-8444-444444444444';
    const booking = {
      booking_id: 'booking-1',
      booking_number: 'BK-1',
      patient_user_id: patientId,
      provider_user_id: providerId,
      service_type_key: 'text_consultation',
      slot_id: slotId,
      status: 'HELD',
      version: 1,
    } as any;

    afterEach(() => jest.restoreAllMocks());

    it('claims an owned offer in the same transaction and marks it claimed', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('SELECT * FROM booking.waitlist_entries')) {
          return [{
            waitlist_id: waitlistId,
            patient_user_id: patientId,
            provider_user_id: providerId,
            service_type_key: 'text_consultation',
            status: 'OFFERED',
            offered_slot_id: slotId,
            offer_expires_at: new Date(Date.now() + 60_000),
          }];
        }
        if (sql.includes('UPDATE booking.waitlist_entries')) return [];
        return [];
      });
      const createHold = jest.spyOn(service, 'createHold').mockResolvedValue(booking);

      await expect(service.claimWaitlistSlot({
        waitlistId,
        patientUserId: patientId,
        slotId,
      })).resolves.toBe(booking);

      expect(createHold).toHaveBeenCalledWith(expect.objectContaining({
        patientUserId: patientId,
        providerUserId: providerId,
        slotId,
        serviceTypeKey: 'text_consultation',
        idempotencyKey: `waitlist-claim:${waitlistId}:${slotId}`,
        manager: expect.anything(),
      }));
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("SET status = 'CLAIMED'"),
        [waitlistId, slotId, patientId],
      );
    });

    it('does not allow another patient to claim the waitlist entry', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('SELECT * FROM booking.waitlist_entries')) {
          return [{ patient_user_id: 'someone-else', status: 'ACTIVE' }];
        }
        return [];
      });
      const createHold = jest.spyOn(service, 'createHold');

      await expect(service.claimWaitlistSlot({
        waitlistId,
        patientUserId: patientId,
        slotId,
      })).rejects.toMatchObject({ message: 'WAITLIST_NOT_OWNED' });
      expect(createHold).not.toHaveBeenCalled();
    });

    it('rejects a different slot than the active offer', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('SELECT * FROM booking.waitlist_entries')) {
          return [{
            patient_user_id: patientId,
            status: 'OFFERED',
            offered_slot_id: slotId,
            offer_expires_at: new Date(Date.now() + 60_000),
          }];
        }
        return [];
      });
      const createHold = jest.spyOn(service, 'createHold');

      await expect(service.claimWaitlistSlot({
        waitlistId,
        patientUserId: patientId,
        slotId: '55555555-5555-4555-8555-555555555555',
      })).rejects.toMatchObject({ message: 'WAITLIST_SLOT_MISMATCH' });
      expect(createHold).not.toHaveBeenCalled();
    });

    it('returns the original booking when a claimed request is retried', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('SELECT * FROM booking.waitlist_entries')) {
          return [{ patient_user_id: patientId, status: 'CLAIMED' }];
        }
        if (sql.includes('SELECT * FROM booking.bookings')) return [booking];
        return [];
      });

      await expect(service.claimWaitlistSlot({
        waitlistId,
        patientUserId: patientId,
        slotId,
      })).resolves.toMatchObject({ booking_id: 'booking-1' });
    });
  });

  describe('Analytics & Operational Metrics', () => {
    it('computes aggregation metrics (today, upcoming, no-show rate, utilization)', async () => {
      mockQuery
        .mockResolvedValueOnce([]) // set_config
        .mockResolvedValueOnce([
          {
            today_count: 5,
            upcoming_count: 12,
            completed_count: 20,
            cancelled_count: 2,
            no_show_count: 1,
            total_bookings: 23,
          },
        ]) // counts
        .mockResolvedValueOnce([
          {
            total_capacity: 50,
            reserved_capacity: 35,
          },
        ]); // slot stats

      const stats = await service.getAnalytics({ providerUserId: 'provider-1' });
      expect(stats.today_count).toBe(5);
      expect(stats.upcoming_count).toBe(12);
      expect(stats.completed_count).toBe(20);
      expect(stats.slot_utilization_pct).toBe(70);
    });
  });
});
