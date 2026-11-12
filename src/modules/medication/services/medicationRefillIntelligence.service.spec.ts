import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationRefillIntelligenceService } from './medicationRefillIntelligence.service';
import { MedicationRefillPolicyService } from './medicationRefillPolicy.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

/**
 * RELEASE-VERIFICATION TEST-01 / RV-B015 regression.
 *
 * This service had no spec at all. It is the component that turns a depletion
 * forecast into a patient-facing refill reminder, and it is reachable from two
 * paths with different guards:
 *   - MedicationDepletionService.updatePrediction() (per intake)
 *   - MedicationRefillScheduler -> evaluateAll()     (cron, every 6 hours)
 *
 * Only the first path used to honour `refill_in_progress`, so the cron kept
 * reminding patients who already had an open refill request. These tests pin
 * both the reminder state machine and the RV-B015 guard on the shared
 * entry point, so the behaviour holds for every caller.
 */
describe('MedicationRefillIntelligenceService', () => {
  let service: MedicationRefillIntelligenceService;
  let inventoryRepo: MockRepository<MedicationInventory>;
  let reminderCore: {
    findActiveReminder: jest.Mock;
    createReminder: jest.Mock;
    cancelReminderByEntity: jest.Mock;
  };
  let policy: { shouldTriggerRefill: jest.Mock };

  const inventoryId = '33333333-3333-3333-3333-333333333333';
  const patientId = '11111111-1111-1111-1111-111111111111';

  const buildInventory = (overrides: Partial<Record<string, unknown>> = {}) =>
    ({
      inventory_id: inventoryId,
      depletion_estimated_at: new Date('2026-02-01T00:00:00.000Z'),
      refill_in_progress: false,
      patient_medication: { patient_id: patientId },
      ...overrides,
    }) as any;

  beforeEach(async () => {
    inventoryRepo = createMockRepository();
    reminderCore = {
      findActiveReminder: jest.fn().mockResolvedValue(null),
      createReminder: jest.fn().mockResolvedValue({ reminder_id: 'rem-1' }),
      cancelReminderByEntity: jest.fn().mockResolvedValue(undefined),
    };
    policy = { shouldTriggerRefill: jest.fn().mockReturnValue(true) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationRefillIntelligenceService,
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        { provide: ReminderCoreService, useValue: reminderCore },
        { provide: MedicationRefillPolicyService, useValue: policy },
      ],
    }).compile();

    service = module.get(MedicationRefillIntelligenceService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('evaluateInventory', () => {
    it('does nothing when there is no depletion forecast', async () => {
      await service.evaluateInventory(
        buildInventory({ depletion_estimated_at: null }),
      );

      expect(policy.shouldTriggerRefill).not.toHaveBeenCalled();
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
      expect(reminderCore.cancelReminderByEntity).not.toHaveBeenCalled();
    });

    it('creates a refill reminder when the policy triggers and none is active', async () => {
      await service.evaluateInventory(buildInventory());

      expect(reminderCore.findActiveReminder).toHaveBeenCalledWith(
        'medication_refill',
        inventoryId,
      );
      expect(reminderCore.createReminder).toHaveBeenCalledWith({
        patient_id: patientId,
        entity_type: 'medication_refill',
        entity_id: inventoryId,
        timezone: 'UTC',
        schedule_config: { type: 'once' },
      });
    });

    it('does not create a duplicate reminder when one is already active', async () => {
      reminderCore.findActiveReminder.mockResolvedValue({
        reminder_id: 'existing',
      });

      await service.evaluateInventory(buildInventory());

      expect(reminderCore.createReminder).not.toHaveBeenCalled();
      expect(reminderCore.cancelReminderByEntity).not.toHaveBeenCalled();
    });

    it('cancels the active reminder when the policy stops triggering', async () => {
      policy.shouldTriggerRefill.mockReturnValue(false);
      reminderCore.findActiveReminder.mockResolvedValue({
        reminder_id: 'existing',
      });

      await service.evaluateInventory(buildInventory());

      expect(reminderCore.cancelReminderByEntity).toHaveBeenCalledWith(
        'medication_refill',
        inventoryId,
      );
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });

    it('leaves state untouched when the policy stops triggering and nothing is active', async () => {
      policy.shouldTriggerRefill.mockReturnValue(false);
      reminderCore.findActiveReminder.mockResolvedValue(null);

      await service.evaluateInventory(buildInventory());

      expect(reminderCore.cancelReminderByEntity).not.toHaveBeenCalled();
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });

    // RV-B015 regression: the guard lives on the shared entry point so the
    // six-hourly cron cannot nag a patient who already requested a refill.
    it('RV-B015: does not remind while a refill is already in progress', async () => {
      await service.evaluateInventory(
        buildInventory({ refill_in_progress: true }),
      );

      expect(policy.shouldTriggerRefill).not.toHaveBeenCalled();
      expect(reminderCore.findActiveReminder).not.toHaveBeenCalled();
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });

    it('RV-B015: does not cancel an existing reminder while a refill is in progress', async () => {
      policy.shouldTriggerRefill.mockReturnValue(false);

      await service.evaluateInventory(
        buildInventory({ refill_in_progress: true }),
      );

      expect(reminderCore.cancelReminderByEntity).not.toHaveBeenCalled();
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });
  });

  describe('evaluateAll', () => {
    it('evaluates every inventory and isolates failures', async () => {
      const good = buildInventory({ inventory_id: 'inv-good' });
      const bad = buildInventory({ inventory_id: 'inv-bad' });
      inventoryRepo.find.mockResolvedValue([bad, good]);
      reminderCore.createReminder
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ reminder_id: 'rem-2' });

      await expect(service.evaluateAll()).resolves.toBeUndefined();

      // The failing inventory must not abort the sweep.
      expect(reminderCore.createReminder).toHaveBeenCalledTimes(2);
      expect(inventoryRepo.find).toHaveBeenCalledWith({
        relations: ['patient_medication'],
      });
    });

    it('RV-B015: skips inventories with an in-progress refill during the sweep', async () => {
      inventoryRepo.find.mockResolvedValue([
        buildInventory({ inventory_id: 'inv-a', refill_in_progress: true }),
        buildInventory({ inventory_id: 'inv-b', refill_in_progress: false }),
      ]);

      await service.evaluateAll();

      expect(reminderCore.createReminder).toHaveBeenCalledTimes(1);
      expect(reminderCore.createReminder).toHaveBeenCalledWith(
        expect.objectContaining({ entity_id: 'inv-b' }),
      );
    });
  });
});
