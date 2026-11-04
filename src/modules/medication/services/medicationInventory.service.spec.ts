import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationInventoryService } from './medicationInventory.service';
import { PatientMedicationService } from './patientMedication.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { DataSource } from 'typeorm';
import { MedicationInventoryClientEventType } from '../dto/apply-medication-inventory-event.dto';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { AuditService } from '../../audit/services/audit.service';
// RELEASE-VERIFICATION TEST-01: providers added for collaborators the service
// constructor gained after this spec was written; without them Nest could not
// construct the service and every case in the file was dead. Mocks cover exactly
// the methods the service invokes.

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { MedicationInventoryEvent } from '../../../entities/medication/medication-inventory-event.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationInventoryService', () => {
  let service: MedicationInventoryService;

  let inventoryRepo: MockRepository<MedicationInventory>;
  let inventoryEventRepo: MockRepository<MedicationInventoryEvent>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let patientMedicationService: { getPatientMedicationOrFail: jest.Mock };
  let reminderCore: {
    findActiveReminder: jest.Mock;
    createReminder: jest.Mock;
    cancelReminderByEntity: jest.Mock;
  };
  let dataSource: { createQueryRunner: jest.Mock; transaction?: jest.Mock };
  let queryRunner: any;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';
  const inventoryId = '33333333-3333-3333-3333-333333333333';

  beforeEach(async () => {
    inventoryRepo = createMockRepository();
    inventoryEventRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();

    patientMedicationService = {
      getPatientMedicationOrFail: jest.fn().mockResolvedValue({
        patient_medication_id: patientMedicationId,
        patient_id: patientId,
        is_active: true,
      }),
    };
    reminderCore = {
      findActiveReminder: jest.fn().mockResolvedValue(null),
      createReminder: jest.fn().mockResolvedValue({ reminder_id: 'rem-1' }),
      cancelReminderByEntity: jest.fn().mockResolvedValue(undefined),
    };
    // consumeMedication() runs inside an explicit QueryRunner under a
    // pessimistic_write lock, so the runner and its manager are mocked here.
    queryRunner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
      manager: {
        createQueryBuilder: jest.fn().mockReturnValue(
          Object.assign(createMockQueryBuilder(), {
            setLock: jest.fn().mockReturnThis(),
          }),
        ),
        findOne: jest.fn().mockResolvedValue(null),
        save: jest.fn().mockImplementation(async (e: any) => e),
        create: jest.fn().mockImplementation((e: any) => e),
      },
    };
    dataSource = { createQueryRunner: jest.fn().mockReturnValue(queryRunner) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationInventoryService,
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        {
          provide: getRepositoryToken(MedicationInventoryEvent),
          useValue: inventoryEventRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          provide: PatientMedicationService,
          useValue: patientMedicationService,
        },
        { provide: ReminderCoreService, useValue: reminderCore },
        { provide: DataSource, useValue: dataSource },
        {
          provide: PatientAccessService,
          useValue: {
            lockCurrentCaregiverAccess: jest
              .fn()
              .mockResolvedValue('caregiver'),
          },
        },
        {
          provide: AuditService,
          useValue: { log: jest.fn().mockResolvedValue(undefined) },
        },
      ],
    }).compile();

    service = module.get<MedicationInventoryService>(
      MedicationInventoryService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /**
   * RELEASE-VERIFICATION TEST-01 (inventory contract realignment).
   *
   * Every fixture in this file was written against column names that do not
   * exist on MedicationInventory (`quantity`, `low_stock_threshold`) and a
   * primary key of `id`. The entity uses `initial_count`, `remaining_count`,
   * `refill_threshold`, and `inventory_id`. Reads go through
   * `repo.findOne(...)` — not a QueryBuilder. Because the old fixtures could
   * not be matched by the service, assertions such as
   * `expect(result.quantity).toBe(20)` were checking a property that no code
   * path ever set. Fixtures and expectations below are aligned to the real
   * service contract, and the previously untested transactional
   * `consumeMedication()` path plus the refill-reminder state machine are now
   * covered.
   */
  const buildInventory = (overrides: Partial<Record<string, unknown>> = {}) =>
    ({
      inventory_id: inventoryId,
      patient_medication_id: patientMedicationId,
      initial_count: 30,
      remaining_count: 30,
      refill_threshold: 5,
      last_updated_count: null,
      last_taken_at: null,
      ...overrides,
    }) as any;

  describe('upsertInventory', () => {
    it('should throw BadRequestException when patientMedicationId is missing', async () => {
      // initial_count is undefined, so the positive-integer guard rejects.
      await expect(
        service.upsertInventory(patientId, {} as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should throw BadRequestException when initial_count is not a non-negative integer', async () => {
      for (const bad of [-1, 1.5, 'invalid', null]) {
        await expect(
          service.upsertInventory(patientId, {
            patient_medication_id: patientMedicationId,
            initial_count: bad,
          } as any),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });

    it('should accept zero initial stock (tracking can start while out of stock) without a zero-delta ledger event', async () => {
      inventoryRepo.findOne.mockResolvedValue(null);
      const created = buildInventory({
        initial_count: 0,
        remaining_count: 0,
        refill_threshold: 5,
      });
      inventoryRepo.create.mockReturnValue(created);
      inventoryRepo.save.mockResolvedValue(created);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 0,
        remaining_count: 0,
        refill_threshold: 5,
      } as any);

      expect(inventoryRepo.create).toHaveBeenCalledWith({
        patient_medication_id: patientMedicationId,
        initial_count: 0,
        remaining_count: 0,
        refill_threshold: 5,
        refill_reminder_enabled: true,
      });
      expect(result.remaining_count).toBe(0);
      // recordInventoryEvent skips zero deltas: an opening balance of 0
      // must not write an event (the ledger forbids quantity_delta = 0).
      expect(inventoryEventRepo.save).not.toHaveBeenCalled();
    });

    it('should reject remaining_count greater than initial_count', async () => {
      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          initial_count: 10,
          remaining_count: 11,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });

    it('should accept a refill_threshold greater than initial_count (a warning level, not a subset of stock)', async () => {
      inventoryRepo.findOne.mockResolvedValue(null);
      const created = buildInventory({
        initial_count: 10,
        remaining_count: 10,
        refill_threshold: 30,
      });
      inventoryRepo.create.mockReturnValue(created);
      inventoryRepo.save.mockResolvedValue(created);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 10,
        refill_threshold: 30,
      } as any);

      expect(inventoryRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ initial_count: 10, refill_threshold: 30 }),
      );
      expect(result.refill_threshold).toBe(30);
    });

    it('should still reject a negative or fractional refill_threshold', async () => {
      for (const bad of [-1, 2.5]) {
        await expect(
          service.upsertInventory(patientId, {
            patient_medication_id: patientMedicationId,
            initial_count: 10,
            refill_threshold: bad,
          } as any),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });

    it('should propagate NotFoundException when patient medication does not exist', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValueOnce(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          initial_count: 10,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(inventoryRepo.findOne).not.toHaveBeenCalled();
      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });

    it('should create inventory when it does not exist, applying documented defaults', async () => {
      inventoryRepo.findOne.mockResolvedValue(null);
      const created = buildInventory();
      inventoryRepo.create.mockReturnValue(created);
      inventoryRepo.save.mockResolvedValue(created);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 30,
      } as any);

      // remaining_count defaults to initial_count; refill_threshold defaults to 5.
      expect(inventoryRepo.create).toHaveBeenCalledWith({
        patient_medication_id: patientMedicationId,
        initial_count: 30,
        remaining_count: 30,
        refill_threshold: 5,
        refill_reminder_enabled: true,
      });
      expect(inventoryRepo.save).toHaveBeenCalledWith(created);
      expect(result.inventory_id).toBe(inventoryId);
    });

    it('should update inventory when it already exists and stamp last_updated_count', async () => {
      const existing = buildInventory({
        initial_count: 30,
        remaining_count: 5,
        refill_threshold: 3,
      });
      inventoryRepo.findOne.mockResolvedValue(existing);
      inventoryRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 20,
        remaining_count: 20,
        refill_threshold: 4,
      } as any);

      expect(inventoryRepo.create).not.toHaveBeenCalled();
      expect(result.initial_count).toBe(20);
      expect(result.remaining_count).toBe(20);
      expect(result.refill_threshold).toBe(4);
      expect(result.last_updated_count).toBeInstanceOf(Date);
    });

    it('should preserve existing remaining_count and refill_threshold when the payload omits them', async () => {
      const existing = buildInventory({
        initial_count: 30,
        remaining_count: 7,
        refill_threshold: 3,
      });
      inventoryRepo.findOne.mockResolvedValue(existing);
      inventoryRepo.save.mockImplementation(async (e: any) => e);

      const result = await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 30,
      } as any);

      expect(result.remaining_count).toBe(7);
      expect(result.refill_threshold).toBe(3);
    });

    it('should re-validate the merged values on the update path', async () => {
      // Stored threshold is already above the new initial_count: the merged
      // payload must be rejected rather than persisted.
      const existing = buildInventory({
        initial_count: 30,
        remaining_count: 30,
        refill_threshold: 12,
      });
      inventoryRepo.findOne.mockResolvedValue(existing);

      await expect(
        service.upsertInventory(patientId, {
          patient_medication_id: patientMedicationId,
          initial_count: 10,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('refill-reminder state machine (handleRefillState)', () => {
    it('creates a refill reminder when remaining_count reaches refill_threshold', async () => {
      const saved = buildInventory({
        initial_count: 30,
        remaining_count: 5,
        refill_threshold: 5,
      });
      inventoryRepo.findOne.mockResolvedValue(null);
      inventoryRepo.create.mockReturnValue(saved);
      inventoryRepo.save.mockResolvedValue(saved);
      reminderCore.findActiveReminder.mockResolvedValue(null);

      await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 30,
        remaining_count: 5,
      } as any);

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
      const saved = buildInventory({ remaining_count: 2, refill_threshold: 5 });
      inventoryRepo.findOne.mockResolvedValue(null);
      inventoryRepo.create.mockReturnValue(saved);
      inventoryRepo.save.mockResolvedValue(saved);
      reminderCore.findActiveReminder.mockResolvedValue({
        reminder_id: 'existing',
      });

      await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 30,
        remaining_count: 2,
      } as any);

      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });

    it('cancels the active reminder once stock rises above the threshold', async () => {
      const saved = buildInventory({
        remaining_count: 20,
        refill_threshold: 5,
      });
      inventoryRepo.findOne.mockResolvedValue(null);
      inventoryRepo.create.mockReturnValue(saved);
      inventoryRepo.save.mockResolvedValue(saved);
      reminderCore.findActiveReminder.mockResolvedValue({
        reminder_id: 'existing',
      });

      await service.upsertInventory(patientId, {
        patient_medication_id: patientMedicationId,
        initial_count: 30,
        remaining_count: 20,
      } as any);

      expect(reminderCore.cancelReminderByEntity).toHaveBeenCalledWith(
        'medication_refill',
        inventoryId,
      );
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });
  });

  describe('getInventory', () => {
    it('should return inventory for patient medication', async () => {
      const stored = buildInventory();
      inventoryRepo.findOne.mockResolvedValue(stored);

      const result = await service.getInventory(patientId, patientMedicationId);

      expect(
        patientMedicationService.getPatientMedicationOrFail,
      ).toHaveBeenCalledWith(patientId, patientMedicationId);
      expect(inventoryRepo.findOne).toHaveBeenCalledWith({
        where: { patient_medication_id: patientMedicationId },
        relations: ['patient_medication'],
      });
      expect(result.inventory_id).toBe(inventoryId);
    });

    it('should throw NotFoundException when inventory does not exist', async () => {
      inventoryRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getInventory(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should not query inventory when the patient medication is not owned by the patient', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValueOnce(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.getInventory(patientId, patientMedicationId),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(inventoryRepo.findOne).not.toHaveBeenCalled();
    });
  });

  // Previously uncovered: this is the only path that mutates stock under a
  // pessimistic_write lock, and it is what the intake flow depends on.
  describe('consumeMedication', () => {
    const lockQb = () => {
      const qb = Object.assign(createMockQueryBuilder(), {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
      });
      queryRunner.manager.createQueryBuilder.mockReturnValue(qb);
      return qb;
    };

    it('should reject a non-positive or non-integer quantity before touching the database', async () => {
      for (const bad of [0, -1, 1.5, 'x', undefined]) {
        await expect(
          service.consumeMedication(patientMedicationId, bad as any),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
    });

    it('should decrement remaining_count and commit', async () => {
      const qb = lockQb();
      const row = buildInventory({
        remaining_count: 10,
        patient_medication: { patient_id: patientId },
      });
      qb.getOne.mockResolvedValue(row);

      const result = await service.consumeMedication(patientMedicationId, 3);

      expect(qb.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(queryRunner.startTransaction).toHaveBeenCalled();
      expect(queryRunner.commitTransaction).toHaveBeenCalled();
      expect(queryRunner.rollbackTransaction).not.toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
      expect(queryRunner.manager.save).toHaveBeenCalled();
      expect(result.remaining_count).toBe(7);
      expect(result.last_taken_at).toBeInstanceOf(Date);
    });

    it('should throw NotFoundException and roll back when no inventory row exists', async () => {
      const qb = lockQb();
      qb.getOne.mockResolvedValue(null);

      await expect(
        service.consumeMedication(patientMedicationId, 1),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
    });

    it('should refuse to over-draw stock rather than going negative', async () => {
      const qb = lockQb();
      qb.getOne.mockResolvedValue(
        buildInventory({
          remaining_count: 2,
          patient_medication: { patient_id: patientId },
        }),
      );

      await expect(
        service.consumeMedication(patientMedicationId, 3),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(queryRunner.manager.save).not.toHaveBeenCalled();
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
    });

    it('should trigger the refill reminder when the draw crosses the threshold', async () => {
      const qb = lockQb();
      qb.getOne.mockResolvedValue(
        buildInventory({
          remaining_count: 5,
          refill_threshold: 5,
          patient_medication: { patient_id: patientId },
        }),
      );
      reminderCore.findActiveReminder.mockResolvedValue(null);

      await service.consumeMedication(patientMedicationId, 1);

      expect(reminderCore.createReminder).toHaveBeenCalledWith(
        expect.objectContaining({
          patient_id: patientId,
          entity_type: 'medication_refill',
          entity_id: inventoryId,
        }),
      );
    });
  });

  describe('management settings & inventory events', () => {
    const updatedAt = new Date('2026-09-01T00:00:00Z');

    it('updateInventorySettings saves threshold/enabled and cancelling refill reminder when disabled', async () => {
      const inv = buildInventory({
        remaining_count: 3,
        refill_threshold: 5,
        refill_reminder_enabled: true,
        updated_at: updatedAt,
      });
      inventoryRepo.findOne.mockResolvedValue(inv);
      inventoryRepo.save.mockImplementation(async (e: any) => e);
      reminderCore.findActiveReminder.mockResolvedValue({
        reminder_id: 'rem-9',
      });

      const saved = await service.updateInventorySettings(
        patientId,
        patientMedicationId,
        {
          refill_threshold: 2,
          refill_reminder_enabled: false,
          expected_updated_at: updatedAt.toISOString(),
        } as any,
      );

      expect(saved.refill_threshold).toBe(2);
      expect(saved.refill_reminder_enabled).toBe(false);
      expect(reminderCore.cancelReminderByEntity).toHaveBeenCalledWith(
        'medication_refill',
        inventoryId,
      );
      expect(reminderCore.createReminder).not.toHaveBeenCalled();
    });

    it('updateInventorySettings accepts a threshold above initial_count and below current stock semantics stay intact', async () => {
      const inv = buildInventory({
        initial_count: 10,
        remaining_count: 4,
        refill_threshold: 5,
        refill_reminder_enabled: true,
        updated_at: updatedAt,
      });
      inventoryRepo.findOne.mockResolvedValue(inv);
      inventoryRepo.save.mockImplementation(async (e: any) => e);

      const saved = await service.updateInventorySettings(
        patientId,
        patientMedicationId,
        {
          refill_threshold: 40,
          expected_updated_at: updatedAt.toISOString(),
        } as any,
      );

      expect(saved.refill_threshold).toBe(40);
      expect(saved.remaining_count).toBe(4);
      // 4 <= 40 with reminders enabled and no active reminder -> exactly
      // one refill reminder is created (dedupe is by active reminder).
      expect(reminderCore.createReminder).toHaveBeenCalledTimes(1);
    });

    it('updateInventorySettings rejects a stale expected_updated_at with 409', async () => {
      inventoryRepo.findOne.mockResolvedValue(
        buildInventory({ updated_at: updatedAt }),
      );
      await expect(
        service.updateInventorySettings(patientId, patientMedicationId, {
          refill_threshold: 3,
          expected_updated_at: '2026-08-01T00:00:00Z',
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(inventoryRepo.save).not.toHaveBeenCalled();
    });

    it('listInventoryEvents returns [] without inventory and newest-first with a clamped limit', async () => {
      inventoryRepo.findOne.mockResolvedValue(null);
      await expect(
        service.listInventoryEvents(patientId, patientMedicationId, 20),
      ).resolves.toEqual([]);

      inventoryRepo.findOne.mockResolvedValue(buildInventory());
      inventoryEventRepo.find.mockResolvedValue([{ event_id: 'e1' }] as any);
      await service.listInventoryEvents(patientId, patientMedicationId, 500);
      expect(inventoryEventRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { created_at: 'DESC' },
          take: 100,
        }),
      );
    });

    function mockEventTransaction(inv: any, existingEvent: any = null) {
      const qb = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(inv),
      };
      const txEventRepo = {
        findOne: jest.fn().mockResolvedValue(existingEvent),
        create: jest.fn((x: any) => x),
        save: jest.fn(async (x: any) => ({ event_id: 'event-1', ...x })),
      };
      const manager = {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
        getRepository: jest.fn((entity: unknown) =>
          entity === PatientMedication
            ? {
                findOne: jest.fn().mockResolvedValue({
                  patient_id: patientId,
                  patient_medication_id: patientMedicationId,
                }),
              }
            : txEventRepo,
        ),
        save: jest.fn(async (e: any) => e),
      };
      dataSource.transaction = jest.fn(
        async (cb: (value: typeof manager) => Promise<unknown>) => cb(manager),
      );
      return { manager, txEventRepo };
    }

    const clientEventId = '44444444-4444-4444-4444-444444444444';

    it('applyInventoryEvent adds a package to initial+remaining and records the event', async () => {
      const inv = buildInventory({ initial_count: 30, remaining_count: 10 });
      const { txEventRepo } = mockEventTransaction(inv);

      const result = await service.applyInventoryEvent(
        patientId,
        patientMedicationId,
        {
          client_event_id: clientEventId,
          event_type: MedicationInventoryClientEventType.PACKAGE_ADDED,
          quantity_delta: 20,
        },
        'user-1',
      );

      expect(result.replayed).toBe(false);
      expect(result.inventory.initial_count).toBe(50);
      expect(result.inventory.remaining_count).toBe(30);
      expect(txEventRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          client_event_id: clientEventId,
          quantity_delta: 20,
          resulting_remaining_count: 30,
        }),
      );
    });

    it('applyInventoryEvent replays the same client_event_id without reapplying the delta', async () => {
      const inv = buildInventory({ initial_count: 50, remaining_count: 30 });
      const { manager } = mockEventTransaction(inv, {
        event_id: 'event-1',
        event_type: 'package_added',
        quantity_delta: 20,
        resulting_remaining_count: 30,
        created_by_user_id: 'user-1',
        note: null,
      });

      const result = await service.applyInventoryEvent(
        patientId,
        patientMedicationId,
        {
          client_event_id: clientEventId,
          event_type: MedicationInventoryClientEventType.PACKAGE_ADDED,
          quantity_delta: 20,
        },
        'user-1',
      );

      expect(result.replayed).toBe(true);
      expect(result.inventory.remaining_count).toBe(30);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('applyInventoryEvent conflicts (409) when a replayed client_event_id carries a different payload', async () => {
      const inv = buildInventory({ initial_count: 50, remaining_count: 30 });
      mockEventTransaction(inv, {
        event_id: 'event-1',
        event_type: 'package_added',
        quantity_delta: 20,
        resulting_remaining_count: 30,
        created_by_user_id: 'user-1',
        note: null,
      });

      await expect(
        service.applyInventoryEvent(
          patientId,
          patientMedicationId,
          {
            client_event_id: clientEventId,
            event_type: MedicationInventoryClientEventType.PACKAGE_ADDED,
            quantity_delta: 10,
          },
          'user-1',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('applyInventoryEvent rejects a stale manual correction and a zero-delta correction', async () => {
      const inv = buildInventory({ initial_count: 30, remaining_count: 10 });
      mockEventTransaction(inv);

      await expect(
        service.applyInventoryEvent(
          patientId,
          patientMedicationId,
          {
            client_event_id: clientEventId,
            event_type: MedicationInventoryClientEventType.MANUAL_ADJUSTMENT,
            target_remaining_count: 4,
            expected_remaining_count: 9,
          },
          'user-1',
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      await expect(
        service.applyInventoryEvent(
          patientId,
          patientMedicationId,
          {
            client_event_id: clientEventId,
            event_type: MedicationInventoryClientEventType.MANUAL_ADJUSTMENT,
            target_remaining_count: 10,
            expected_remaining_count: 10,
          },
          'user-1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('applyInventoryEvent validates the payload before opening a transaction', async () => {
      await expect(
        service.applyInventoryEvent(patientId, patientMedicationId, {
          client_event_id: clientEventId,
          event_type: MedicationInventoryClientEventType.PACKAGE_ADDED,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.transaction).toBeUndefined();
    });
  });
});
