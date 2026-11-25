import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationIntakeService } from './medicationIntake.service';
import { RecordIntakeDto } from '../dto/record-intake.dto';
import { PatientMedicationService } from './patientMedication.service';
import { MedicationStreakService } from './medicationStreak.service';
import { MedicationDepletionService } from './medicationDepletion.service';
import { MedicationAdherenceSyncService } from '../../medication-adherence/services/medicationAdherence.service';
import { AuditService } from '../../audit/services/audit.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
// RELEASE-VERIFICATION TEST-01: the service constructor gained four
// collaborators after this spec was written, so the test module could not be
// compiled by Nest ("can't resolve dependencies") and every case in this file
// was dead. They are supplied below as explicit jest.fn() mocks for exactly the
// methods recordIntake invokes. No assertion was weakened.

import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { PatientInjectionLog } from '../../../entities/medication/patient-injection-log.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';

import {
  createMockQueryBuilder,
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

describe('MedicationIntakeService', () => {
  let service: MedicationIntakeService;

  let intakeLogRepo: MockRepository<MedicationIntakeLog>;
  let patientMedicationRepo: MockRepository<PatientMedication>;
  let inventoryRepo: MockRepository<MedicationInventory>;

  const patientId = '11111111-1111-1111-1111-111111111111';
  const patientMedicationId = '22222222-2222-2222-2222-222222222222';

  // The real MedicationStreakService exposes `recordDose(patientMedicationId,
  // takenAt)`; the old mock exposed `recordTakenDose`/`recordMissedDose`, which
  // no implementation has ever had. `recordDose` is the method recordIntake
  // calls for a TAKEN dose.
  const streakService = {
    recordDose: jest.fn(),
  };

  const patientMedicationService = {
    getPatientMedicationOrFail: jest.fn(),
  };

  const depletionService = {
    updatePrediction: jest.fn(),
  };

  const adherenceSyncService = {
    syncFromIntake: jest.fn(),
  };

  // recordIntake writes inside `intakeLogRepo.manager.transaction(cb)`; the
  // shared repository mock has no manager, so one is attached here.
  let manager: any;

  /**
   * RELEASE-VERIFICATION TEST-01.
   *
   * `recordIntake` compares `dto.status` against `MedicationIntakeStatus`, whose
   * values are UPPER-CASE ('TAKEN' | 'MISSED' | 'SKIPPED'). The wire value a
   * client sends is lower case and is normalised by `@Transform` on
   * `RecordIntakeDto` — a transform that only runs when the payload passes
   * through the global ValidationPipe. A unit test that hands the service a raw
   * object literal bypasses that pipe, so `status: 'taken'` never equalled
   * `MedicationIntakeStatus.TAKEN` and the TAKEN-only branches (inventory
   * decrement, streak write) were silently skipped.
   *
   * Three cases in this file were passing for that reason alone, including
   * "should not decrease inventory below zero" and "should record missed dose
   * and reset streak" — both asserted a no-op that happened regardless of the
   * behaviour under test.
   *
   * Building the DTO with `plainToInstance` runs the REAL transform, so the
   * service sees exactly what it sees in production, and the transform itself is
   * now covered too.
   */
  const intakeDto = (payload: Record<string, unknown>): RecordIntakeDto =>
    plainToInstance(RecordIntakeDto, payload);

  const makeManager = () => {
    const manager: any = {
      exists: jest.fn().mockResolvedValue(false),
      create: jest
        .fn()
        .mockImplementation((_e: unknown, payload: unknown) => payload),
      save: jest
        .fn()
        .mockImplementation(async (e: any) => ({ log_id: 'log-1', ...e })),
      findOne: jest.fn().mockResolvedValue(null),
      getRepository: jest
        .fn()
        .mockReturnValue({ findOne: jest.fn().mockResolvedValue(null) }),
    };
    manager.transaction = jest
      .fn()
      .mockImplementation(async (cb: any) => cb(manager));
    return manager;
  };

  beforeEach(async () => {
    intakeLogRepo = createMockRepository();
    patientMedicationRepo = createMockRepository();
    inventoryRepo = createMockRepository();

    jest.clearAllMocks();
    manager = makeManager();
    (intakeLogRepo as any).manager = manager;
    patientMedicationService.getPatientMedicationOrFail.mockResolvedValue({
      patient_medication_id: patientMedicationId,
      patient_id: patientId,
      is_active: true,
    });
    adherenceSyncService.syncFromIntake.mockResolvedValue({ synced: false });
    depletionService.updatePrediction.mockResolvedValue(undefined);
    streakService.recordDose.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationIntakeService,
        {
          provide: AuditService,
          useValue: { log: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: PatientAccessService,
          useValue: {
            lockCurrentCaregiverAccess: jest.fn().mockResolvedValue('patient'),
          },
        },
        {
          provide: getRepositoryToken(MedicationIntakeLog),
          useValue: intakeLogRepo,
        },
        {
          provide: getRepositoryToken(PatientMedication),
          useValue: patientMedicationRepo,
        },
        {
          provide: getRepositoryToken(MedicationInventory),
          useValue: inventoryRepo,
        },
        {
          provide: getRepositoryToken(PatientInjectionLog),
          useValue: createMockRepository(),
        },
        // Provided under the CLASS tokens the service actually injects. The
        // previous version registered the string 'MedicationStreakService',
        // which is a different DI token and therefore resolved nothing.
        {
          provide: PatientMedicationService,
          useValue: patientMedicationService,
        },
        { provide: MedicationStreakService, useValue: streakService },
        { provide: MedicationDepletionService, useValue: depletionService },
        {
          provide: MedicationAdherenceSyncService,
          useValue: adherenceSyncService,
        },
      ],
    }).compile();

    service = module.get<MedicationIntakeService>(MedicationIntakeService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('recordIntake', () => {
    it('rejects a missing patient_medication_id at the DTO boundary with a 400-class violation', async () => {
      // RELEASE-VERIFICATION TEST-01. This case used to expect the SERVICE to
      // throw BadRequestException for a missing patient_medication_id. It never
      // did: `RecordIntakeDto.patient_medication_id` is decorated `@IsUUID()`
      // with no `@IsOptional()`, so the global ValidationPipe rejects the
      // request with 400 before the service is reached. Asserting a service-level
      // BadRequestException was testing the wrong layer and could only ever pass
      // by accident.
      //
      // The 400 is therefore asserted where it is actually produced, and the
      // service-level contract (it cannot invent an id) is asserted separately
      // in the next case.
      const dto = Object.assign(new RecordIntakeDto(), { status: 'taken' });
      const errors = await validate(dto);
      const field = errors.find((e) => e.property === 'patient_medication_id');
      expect(field).toBeDefined();
      expect(field!.constraints).toHaveProperty('isUuid');
    });

    it('propagates the collaborator rejection when the medication cannot be resolved', async () => {
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValue(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.recordIntake(
          patientId,
          'actor-user-id',
          intakeDto({
            status: 'taken',
          }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      // Nothing may be written when the medication cannot be resolved.
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when patient medication does not exist', async () => {
      // recordIntake resolves the medication through PatientMedicationService,
      // not through a repository it owns.
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValue(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.recordIntake(
          patientId,
          'actor-user-id',
          intakeDto({
            patient_medication_id: patientMedicationId,
            status: 'taken',
          }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('should record taken intake successfully', async () => {
      // RELEASE-VERIFICATION TEST-01: recordIntake writes inside
      // `intakeLogRepo.manager.transaction(cb)` and uses the transaction's own
      // EntityManager (`manager.exists/create/save/findOne`). Mocking the
      // repository's create/save therefore observed nothing and the assertions
      // passed or failed for the wrong reason. They are retargeted at the
      // manager, which is the object the service really calls.
      manager.exists.mockResolvedValue(false);
      manager.save.mockImplementation(async (e: any) => ({
        log_id: 'log-id',
        ...e,
      }));
      manager.findOne.mockResolvedValue(null); // no inventory row
      streakService.recordDose.mockResolvedValue({ current_streak: 2 });
      adherenceSyncService.syncFromIntake.mockResolvedValue({
        synced: true,
        status: 'taken',
      });

      const result = await service.recordIntake(
        patientId,
        'actor-user-id',
        intakeDto({
          patient_medication_id: patientMedicationId,
          status: 'taken',
          expected_at: new Date().toISOString(),
        }),
      );

      expect(manager.transaction).toHaveBeenCalled();
      expect(manager.create).toHaveBeenCalled();
      expect(manager.save).toHaveBeenCalled();
      // The transaction returns the CREATED log (not the saved one), so the
      // mock must echo the payload it is given; `taken_at` on that object is
      // what gates the streak write.
      expect(streakService.recordDose).toHaveBeenCalledWith(
        patientMedicationId,
        expect.any(Date),
      );
      // `status` is the canonical enum value: RecordIntakeDto's @Transform
      // upper-cases the wire value before the service persists it.
      expect(result).toMatchObject({
        patient_medication_id: patientMedicationId,
        status: MedicationIntakeStatus.TAKEN,
        adherence_status: 'taken',
      });
    });

    it('refuses to write a duplicate intake log for the same slot', async () => {
      // The transaction first probes for an existing log; a hit must abort the
      // write rather than record the dose twice.
      manager.exists.mockResolvedValue(true);

      await expect(
        service.recordIntake(
          patientId,
          'actor-user-id',
          intakeDto({
            patient_medication_id: patientMedicationId,
            status: 'taken',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('maps a raced duplicate INSERT (unique index) to the same 409, not a 500', async () => {
      // Two concurrent retries can both pass the exists probe; the unique
      // index UQ_medication_intake_patient_expected then rejects the loser
      // at INSERT time. The service must translate PG 23505 into the same
      // ConflictException the probe path raises.
      manager.exists.mockResolvedValue(false);
      manager.save.mockRejectedValue(
        Object.assign(
          new Error('duplicate key value violates unique constraint'),
          {
            driverError: {
              code: '23505',
              constraint: 'UQ_medication_intake_patient_expected',
            },
          },
        ),
      );

      await expect(
        service.recordIntake(
          patientId,
          'actor-user-id',
          intakeDto({
            patient_medication_id: patientMedicationId,
            status: 'taken',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should decrease inventory when dose is taken and inventory exists', async () => {
      manager.exists.mockResolvedValue(false);
      manager.save.mockImplementation(async (e: any) => e);

      // RELEASE-VERIFICATION TEST-01: the MedicationInventory entity has no
      // `quantity` column — the decrement target is `remaining_count`
      // (`initial_count`, `remaining_count`, `refill_threshold`,
      // `last_taken_at`). The old fixture set a field the service never reads,
      // so the assertion could not observe the decrement at all.
      const inventory = {
        inventory_id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        remaining_count: 5,
        last_taken_at: null as Date | null,
      };
      manager.findOne.mockResolvedValue(inventory);

      await service.recordIntake(
        patientId,
        'actor-user-id',
        intakeDto({
          patient_medication_id: patientMedicationId,
          status: 'taken',
        }),
      );

      expect(manager.save).toHaveBeenCalledWith(
        expect.objectContaining({ remaining_count: 4 }),
      );
      expect(inventory.remaining_count).toBe(4);
      expect(inventory.last_taken_at).toBeInstanceOf(Date);
    });

    it('refuses to record a taken dose when inventory is already empty', async () => {
      // RELEASE-VERIFICATION TEST-01: this case was passing VACUOUSLY — the
      // inventory branch never ran (the mocked manager returned no row) and the
      // assertion `inventory.quantity === 0` held trivially against a field the
      // entity does not even have.
      //
      // The real contract is stronger than "clamp at zero": when
      // `remaining_count <= 0` the service throws
      // BadRequestException('Medication inventory is empty') INSIDE the
      // transaction, so the dose is not recorded at all and the count cannot go
      // negative. That is what is asserted now.
      manager.exists.mockResolvedValue(false);
      manager.save.mockImplementation(async (e: any) => e);

      const inventory = {
        inventory_id: 'inventory-id',
        patient_medication_id: patientMedicationId,
        remaining_count: 0,
      };
      manager.findOne.mockResolvedValue(inventory);

      await expect(
        service.recordIntake(
          patientId,
          'actor-user-id',
          intakeDto({
            patient_medication_id: patientMedicationId,
            status: 'taken',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      // The clamp is not the mechanism — the write is refused.
      expect(inventory.remaining_count).toBe(0);
      expect(manager.save).not.toHaveBeenCalledWith(
        expect.objectContaining({ inventory_id: 'inventory-id' }),
      );
    });

    it('should record missed dose and reset streak', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      // A MISSED dose performs no streak write: MedicationStreakService has no
      // missed-dose entry point. The streak is reset implicitly on the next
      // taken dose, because recordDose() sets current_streak = 1 when the gap
      // since last_taken_date is more than one day. Recorded as RELEASE bug
      // RV-B014 (P3, deferred product decision) rather than silently changing
      // runtime behaviour here.
      streakService.recordDose.mockClear();

      const result = await service.recordIntake(
        patientId,
        'actor-user-id',
        intakeDto({
          patient_medication_id: patientMedicationId,
          status: 'missed',
        }),
      );

      expect(streakService.recordDose).not.toHaveBeenCalled();
      // Canonical enum value after the DTO transform (was asserted as the
      // lower-case wire form, which the service never persists).
      expect(result.status).toBe(MedicationIntakeStatus.MISSED);
      // A missed dose must not touch inventory either.
      expect(manager.findOne).not.toHaveBeenCalled();
    });

    it('should record skipped dose without decreasing inventory', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      intakeLogRepo.create.mockImplementation((payload) => payload);
      intakeLogRepo.save.mockImplementation(async (payload) => ({
        id: 'log-id',
        ...payload,
      }));

      const result = await service.recordIntake(
        patientId,
        'actor-user-id',
        intakeDto({
          patient_medication_id: patientMedicationId,
          status: 'skipped',
        }),
      );

      // The inventory branch is TAKEN-only; assert against the transaction
      // manager, which is the object that would perform the write.
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(result.status).toBe(MedicationIntakeStatus.SKIPPED);
    });
  });

  describe('listIntakeLogs', () => {
    it('should list intake logs for patient medication', async () => {
      patientMedicationRepo.findOne.mockResolvedValue({
        id: patientMedicationId,
        patient_id: patientId,
      });

      // RELEASE-VERIFICATION TEST-01: listIntakeLogs reads through
      // `createQueryBuilder('log').where('log.patient_medication_id = :pm') …
      // .getMany()`. The old `findAndCount` mock was never consulted, so the
      // call died on `undefined.where`.
      const logs = [
        {
          log_id: 'log-id',
          patient_medication_id: patientMedicationId,
          status: 'taken',
        },
      ];
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue(logs);
      intakeLogRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.listIntakeLogs(
        patientId,
        patientMedicationId,
        { limit: 10 },
      );

      expect(intakeLogRepo.createQueryBuilder).toHaveBeenCalledWith('log');
      expect(qb.where).toHaveBeenCalledWith('log.patient_medication_id = :pm', {
        pm: patientMedicationId,
      });
      expect(qb.orderBy).toHaveBeenCalledWith('log.expected_at', 'DESC');
      expect(result).toEqual(logs);
    });

    it('clamps the intake-log page size to 100', async () => {
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([]);
      intakeLogRepo.createQueryBuilder.mockReturnValue(qb);

      await service.listIntakeLogs(patientId, patientMedicationId, {
        limit: 100000,
      });

      expect(qb.take).toHaveBeenCalledWith(100);
    });

    it('applies the status and date-range filters when supplied', async () => {
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([]);
      intakeLogRepo.createQueryBuilder.mockReturnValue(qb);

      await service.listIntakeLogs(patientId, patientMedicationId, {
        status: 'taken',
        from: '2026-01-01',
        to: '2026-01-31',
      } as any);

      expect(qb.andWhere).toHaveBeenCalledWith('log.status = :status', {
        status: 'taken',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('log.expected_at >= :from', {
        from: new Date('2026-01-01'),
      });
      expect(qb.andWhere).toHaveBeenCalledWith('log.expected_at <= :to', {
        to: new Date('2026-01-31'),
      });
    });

    it('should throw NotFoundException if patient medication does not exist', async () => {
      // Ownership is enforced before any read: the list is scoped through
      // PatientMedicationService.getPatientMedicationOrFail(patientId, id),
      // which is what stops one patient reading another patient's log.
      patientMedicationService.getPatientMedicationOrFail.mockRejectedValue(
        new NotFoundException('Patient medication not found'),
      );

      await expect(
        service.listIntakeLogs(patientId, patientMedicationId, {
          limit: 10,
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(intakeLogRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('voidIntake', () => {
    it('successfully voids a taken intake and reverts inventory', async () => {
      const mockLog = {
        log_id: 'log-1',
        patient_medication_id: patientMedicationId,
        status: MedicationIntakeStatus.TAKEN,
        dose_taken: 2,
        patient_medication: { patient_id: patientId },
      };
      const mockInventory = {
        inventory_id: 'inv-1',
        patient_medication_id: patientMedicationId,
        remaining_count: 8,
      };

      manager.findOne = jest.fn().mockImplementation(async (entity: any) => {
        if (entity === MedicationIntakeLog) return mockLog;
        if (entity === MedicationInventory) return mockInventory;
        return null;
      });
      manager.update = jest.fn().mockResolvedValue({ affected: 1 });

      const result = await service.voidIntake(patientId, 'user-1', 'log-1');
      expect(result.success).toBe(true);
      expect(result.status).toBe('VOIDED');
      expect(mockInventory.remaining_count).toBe(10); // 8 + 2
      expect(manager.save).toHaveBeenCalled();
    });

    it('rejects voiding if intake log is not found for patient', async () => {
      manager.findOne = jest.fn().mockResolvedValue(null);
      await expect(
        service.voidIntake(patientId, 'user-1', 'nonexistent-log'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects double voiding if already skipped/voided', async () => {
      manager.findOne = jest.fn().mockResolvedValue({
        log_id: 'log-1',
        status: MedicationIntakeStatus.SKIPPED,
        patient_medication: { patient_id: patientId },
      });
      await expect(
        service.voidIntake(patientId, 'user-1', 'log-1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('getPatientInjectionHistory', () => {
    it('returns injection history logs for the given patient', async () => {
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([
        {
          id: 'inj-1',
          patient_id: patientId,
          patient_medication_id: patientMedicationId,
          injection_site: 'abdomen_right_upper',
          injected_at: new Date('2026-11-09T10:00:00Z'),
          created_at: new Date('2026-11-09T10:00:00Z'),
          patient_medication: {
            custom_name: 'انسولین لانتوس',
          },
        },
      ]);
      (service as any).injectionLogRepo.createQueryBuilder = jest
        .fn()
        .mockReturnValue(qb);

      const history = await service.getPatientInjectionHistory(
        patientId,
        'user-1',
      );
      expect(history.length).toBe(1);
      expect(history[0].injection_site).toBe('abdomen_right_upper');
      expect(history[0].medication_name).toBe('انسولین لانتوس');
    });
  });
});
