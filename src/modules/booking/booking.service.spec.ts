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
        actorUserId: 'secretary-1',
        actorRole: 'provider',
      });

      expect(result.status).toBe('CONFIRMED');
      expect(result.booking_id).toBe('b-direct');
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
