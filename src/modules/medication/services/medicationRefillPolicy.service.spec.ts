import { MedicationRefillPolicyService } from './medicationRefillPolicy.service';

/**
 * RELEASE-VERIFICATION TEST-01 (policy contract realignment).
 *
 * The previous version of this spec tested an API that no longer exists: it
 * called `shouldTriggerRefill({ remaining_quantity, low_stock_threshold,
 * refill_in_progress })` and asserted quantity-vs-threshold comparisons. The
 * service now takes a projected DEPLETION DATE and answers a purely temporal
 * question — "has the refill window opened?" — comparing `now` against
 * `depletionDate - (pharmacyLeadTimeDays + refillWindowDays)`.
 *
 * Passing those old object fixtures made the service call `.getTime()` on a
 * plain object, so all eight cases failed with a TypeError. The quantity-side
 * logic the old spec was reaching for lives in
 * MedicationInventoryService.handleRefillState (`remaining_count <=
 * refill_threshold`) and the `refill_in_progress` gate lives in
 * MedicationRefillIntelligenceService (RV-B015); both are covered in their own
 * specs. This file now pins the temporal contract, including its exact
 * boundary.
 *
 * System time is faked so the boundary assertions are deterministic rather
 * than depending on how many milliseconds elapsed between test setup and the
 * service's own `new Date()`.
 */
describe('MedicationRefillPolicyService', () => {
  let service: MedicationRefillPolicyService;

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const NOW = new Date('2026-03-01T12:00:00.000Z');

  const daysFromNow = (days: number) =>
    new Date(NOW.getTime() + days * MS_PER_DAY);

  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.setSystemTime(NOW);
    service = new MedicationRefillPolicyService();
  });

  describe('policy parameters', () => {
    it('exposes the pharmacy lead time and refill window used by the horizon', () => {
      expect(service.getPharmacyLeadTimeDays()).toBe(2);
      expect(service.getRefillWindowDays()).toBe(3);
    });
  });

  describe('shouldTriggerRefill', () => {
    it('returns false when the depletion date is null', () => {
      expect(service.shouldTriggerRefill(null)).toBe(false);
    });

    it('returns false when the depletion date is undefined', () => {
      expect(service.shouldTriggerRefill(undefined)).toBe(false);
    });

    it('returns false when the depletion date is an invalid Date', () => {
      expect(service.shouldTriggerRefill(new Date('not-a-date'))).toBe(false);
    });

    it('returns false while depletion is still beyond the lead+window horizon', () => {
      // Horizon is 2 + 3 = 5 days. Depletion in 10 days -> trigger date is in
      // 5 days, which has not been reached.
      expect(service.shouldTriggerRefill(daysFromNow(10))).toBe(false);
      expect(service.shouldTriggerRefill(daysFromNow(6))).toBe(false);
    });

    it('returns true exactly when the horizon is reached (inclusive boundary)', () => {
      // depletion - 5 days == now, and the comparison is `now >= triggerDate`.
      expect(service.shouldTriggerRefill(daysFromNow(5))).toBe(true);
    });

    it('returns true once depletion is inside the window', () => {
      expect(service.shouldTriggerRefill(daysFromNow(4))).toBe(true);
      expect(service.shouldTriggerRefill(daysFromNow(1))).toBe(true);
    });

    it('returns true when depletion is already in the past', () => {
      expect(service.shouldTriggerRefill(daysFromNow(-1))).toBe(true);
      expect(service.shouldTriggerRefill(NOW)).toBe(true);
    });

    it('is stable for repeated evaluation of the same date (idempotent)', () => {
      const depletion = daysFromNow(4);
      expect(service.shouldTriggerRefill(depletion)).toBe(true);
      expect(service.shouldTriggerRefill(depletion)).toBe(true);
      // The argument must not be mutated by evaluation.
      expect(depletion.getTime()).toBe(NOW.getTime() + 4 * MS_PER_DAY);
    });
  });
});
