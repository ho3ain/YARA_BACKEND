import { Test, TestingModule } from '@nestjs/testing';
import { Repository, DataSource, EntityManager } from 'typeorm';
import type { IsolationLevel } from 'typeorm/driver/types/IsolationLevel';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CareTaskService } from './care-task.service';
import { CareCircleLifecycleNotifier } from '../../notification/services/care-circle-lifecycle-notifier.service';
import { CareTask } from '../entities/care-task.entity';
import {
  CareTaskStatus,
  CareTaskConfirmationStatus,
  CareTaskPriority,
  CareTaskType,
} from '../entities/care-task.entity';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

describe('CareTaskService', () => {
  let service: CareTaskService;
  let taskRepo: jest.Mocked<Repository<CareTask>>;
  let patientAccess: jest.Mocked<PatientAccessService>;
  let auditLog: jest.Mock;
  let lockAccess: jest.Mock;
  let dataSource: jest.Mocked<DataSource>;

  const actorCompanionC: AuthenticatedUser = {
    sub: 'user-companion-c',
    user_id: 'user-companion-c',
    role: UserRole.CAREGIVER,
  };

  const actorCompanionD: AuthenticatedUser = {
    sub: 'user-companion-d',
    user_id: 'user-companion-d',
    role: UserRole.CAREGIVER,
  };

  const actorPatientA: AuthenticatedUser = {
    sub: 'user-patient-a',
    user_id: 'user-patient-a',
    role: UserRole.PATIENT,
  };

  const patientId = 'patient-1';

  beforeEach(async () => {
    auditLog = jest.fn();
    lockAccess = jest.fn().mockResolvedValue('caregiver');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CareTaskService,
        {
          provide: EncryptionService,
          useValue: { encrypt: jest.fn((val) => val), decrypt: jest.fn((val) => val) },
        },
        {
          provide: CareCircleLifecycleNotifier,
          useValue: { notify: jest.fn(() => Promise.resolve()) },
        },
        {
          provide: getRepositoryToken(CareTask),
          useValue: {
            findOne: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
            createQueryBuilder: jest.fn(),
          },
        },
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn(),
            getRepository: jest.fn(),
          },
        },
        {
          provide: PatientAccessService,
          useValue: {
            resolvePatientIdForActor: jest.fn(),
            lockCurrentCaregiverAccess: lockAccess,
          },
        },
        {
          provide: AuditService,
          useValue: {
            log: auditLog,
          },
        },
      ],
    }).compile();

    service = module.get(CareTaskService);
    taskRepo = module.get(getRepositoryToken(CareTask));
    patientAccess = module.get(PatientAccessService);
    dataSource = module.get(DataSource);
  });

  describe('createTask', () => {
    const dto = {
      patient_id: patientId,
      title: 'Measure blood pressure',
      task_type: CareTaskType.MEASUREMENT,
      priority: CareTaskPriority.HIGH,
    };

    it('creates a task and returns response', async () => {
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      taskRepo.create.mockReturnValue({} as CareTask);
      const saved = {
        id: 'task-1',
        ...dto,
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        created_by_user_id: actorCompanionC.user_id,
        assigned_to_user_id: actorCompanionC.user_id,
        created_at: new Date(),
        updated_at: new Date(),
        description: null,
        due_at: null,
        completed_at: null,
        completed_by_user_id: null,
        related_treatment_id: null,
        related_occurrence_id: null,
        patient_confirmation_required: false,
        patient_confirmation_status: CareTaskConfirmationStatus.NONE,
      };
      taskRepo.save.mockResolvedValue(saved as CareTask);
      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            create: (_cls: unknown, obj: object) => obj,
            save: () => saved,
            insert: jest.fn(),
            getRepository: () => ({
              findOne: jest.fn().mockResolvedValue(null),
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.createTask(actorCompanionC, dto);
      expect(result.id).toBe('task-1');
      expect(result.title).toBe('Measure blood pressure');
      expect(result.status).toBe(CareTaskStatus.PENDING);
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'care_task.created' }),
      );
    });

    it('Scenario C & D: Companion C creates appointment task assigned to Companion D', async () => {
      const apptDto = {
        patient_id: patientId,
        title: 'Doctor Consultation Escort',
        task_type: CareTaskType.APPOINTMENT,
        priority: CareTaskPriority.NORMAL,
        assigned_to_user_id: actorCompanionD.user_id,
      };
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      taskRepo.create.mockReturnValue({} as CareTask);
      const saved = {
        id: 'task-appt-1',
        ...apptDto,
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        created_by_user_id: actorCompanionC.user_id,
        assigned_to_user_id: actorCompanionD.user_id,
        created_at: new Date(),
        updated_at: new Date(),
        description: null,
        due_at: null,
        completed_at: null,
        completed_by_user_id: null,
        related_treatment_id: null,
        related_occurrence_id: null,
        patient_confirmation_required: false,
        patient_confirmation_status: CareTaskConfirmationStatus.NONE,
      };
      taskRepo.save.mockResolvedValue(saved as CareTask);
      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            create: (_cls: unknown, obj: object) => obj,
            save: () => saved,
            insert: jest.fn(),
            getRepository: () => ({
              findOne: jest.fn().mockResolvedValue(null),
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.createTask(actorCompanionC, apptDto);
      expect(result.id).toBe('task-appt-1');
      expect(result.created_by_user_id).toBe('user-companion-c');
      expect(result.assigned_to_user_id).toBe('user-companion-d');
    });

    it('rejects when actor lacks access to patient', async () => {
      patientAccess.resolvePatientIdForActor.mockRejectedValue(
        new ForbiddenException('Caregiver not linked to patient'),
      );
      await expect(service.createTask(actorCompanionC, dto)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('listTasks & Actor / Patient Context security', () => {
    it('Scenario A & B: lists tasks scoped to resolved patientId with assigned_to filter', async () => {
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);

      const qbMock: any = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([
          [
            {
              id: 'task-1',
              patient_id: patientId,
              created_by_user_id: 'patient-user-1',
              assigned_to_user_id: actorCompanionC.user_id,
              task_type: CareTaskType.MEDICATION,
              status: CareTaskStatus.PENDING,
              priority: CareTaskPriority.HIGH,
              title: 'Take morning medicine',
              description: null,
              due_at: null,
              completed_at: null,
              completed_by_user_id: null,
              related_treatment_id: null,
              related_occurrence_id: null,
              patient_confirmation_required: false,
              patient_confirmation_status: CareTaskConfirmationStatus.NONE,
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
          1,
        ]),
      };

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            getRepository: () => ({
              createQueryBuilder: () => qbMock,
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.listTasks(actorCompanionC, {
        patient_id: patientId,
        assigned_to_user_id: actorCompanionC.user_id,
      });

      expect(patientAccess.resolvePatientIdForActor).toHaveBeenCalledWith(
        actorCompanionC,
        patientId,
        expect.anything(),
      );
      expect(qbMock.andWhere).toHaveBeenCalledWith('task.patient_id = :pid', {
        pid: patientId,
      });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'task.assigned_to_user_id = :aid',
        { aid: actorCompanionC.user_id },
      );
      expect(result.items).toHaveLength(1);
      expect(result.items[0].assigned_to_user_id).toBe(actorCompanionC.user_id);
    });

    it('Scenario E: rejects cross-patient listing when actor lacks relationship (IDOR protection)', async () => {
      const unauthorizedPatientId = 'patient-unauthorized-99';
      patientAccess.resolvePatientIdForActor.mockRejectedValue(
        new ForbiddenException('Actor lacks relationship with patient'),
      );

      await expect(
        service.listTasks(actorCompanionC, { patient_id: unauthorizedPatientId }),
      ).rejects.toThrow(ForbiddenException);

      expect(auditLog).not.toHaveBeenCalled();
    });

    it('applies date-range boundaries (due_after and due_before) without silent dropping', async () => {
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);

      const qbMock: any = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            getRepository: () => ({
              createQueryBuilder: () => qbMock,
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      await service.listTasks(actorCompanionC, {
        patient_id: patientId,
        due_after: '2026-11-01T00:00:00Z',
        due_before: '2026-11-30T23:59:59Z',
      });

      expect(qbMock.andWhere).toHaveBeenCalledWith('task.due_at >= :da', {
        da: new Date('2026-11-01T00:00:00Z'),
      });
      expect(qbMock.andWhere).toHaveBeenCalledWith('task.due_at <= :db', {
        db: new Date('2026-11-30T23:59:59Z'),
      });
    });
  });

  describe('assignTask & Lifecycle delegation audit', () => {
    it('reassigns task from Companion D to Companion E and logs previous and new assignee in audit', async () => {
      const existingTask = {
        id: 'task-10',
        patient_id: patientId,
        created_by_user_id: actorCompanionC.user_id,
        assigned_to_user_id: actorCompanionD.user_id,
        status: CareTaskStatus.PENDING,
        patient_confirmation_required: false,
        patient_confirmation_status: CareTaskConfirmationStatus.NONE,
      } as CareTask;

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue(existingTask),
            save: jest.fn().mockImplementation((t) => t),
            getRepository: () => ({
              findOne: jest.fn().mockResolvedValue(null),
              save: jest.fn(),
              create: (obj: object) => obj,
            }),
            query: jest.fn(),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.assignTask(
        actorCompanionC,
        'task-10',
        'user-companion-e',
      );

      expect(result.assigned_to_user_id).toBe('user-companion-e');
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'care_task.assigned',
          payload: expect.objectContaining({
            assigned_to: 'user-companion-e',
            previous_assignee: 'user-companion-d',
          }),
        }),
      );
    });
  });

  describe('completeTask & Actor Attribution', () => {
    it('marks task as completed with actor attribution and completed_at timestamp', async () => {
      const pendingTask = {
        id: 'task-comp-1',
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        created_by_user_id: actorCompanionC.user_id,
        assigned_to_user_id: actorCompanionD.user_id,
        patient_confirmation_required: false,
        patient_confirmation_status: CareTaskConfirmationStatus.NONE,
      } as CareTask;

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue(pendingTask),
            save: jest.fn().mockImplementation((t) => t),
            getRepository: () => ({
              findOne: jest.fn().mockResolvedValue(null),
              save: jest.fn(),
              create: (obj: object) => obj,
            }),
            query: jest.fn(),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.completeTask(actorCompanionD, 'task-comp-1');

      expect(result.status).toBe(CareTaskStatus.COMPLETED);
      expect(result.completed_by_user_id).toBe('user-companion-d');
      expect(result.completed_at).toBeInstanceOf(Date);
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'care_task.completed',
          payload: expect.objectContaining({
            completed_by: 'user-companion-d',
          }),
        }),
      );
    });

    it('rejects completion if patient confirmation is required but not yet confirmed', async () => {
      const unconfirmedTask = {
        id: 'task-comp-unconfirmed',
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        created_by_user_id: actorCompanionC.user_id,
        assigned_to_user_id: actorCompanionD.user_id,
        patient_confirmation_required: true,
        patient_confirmation_status: CareTaskConfirmationStatus.REQUESTED,
      } as CareTask;

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue(unconfirmedTask),
            query: jest.fn(),
            getRepository: () => ({
              findOne: jest.fn().mockResolvedValue(null),
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      await expect(
        service.completeTask(actorCompanionD, 'task-comp-unconfirmed'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('patientConfirm & Authorization boundary', () => {
    it('allows the subject patient to confirm a task awaiting confirmation', async () => {
      const taskNeedingConfirmation = {
        id: 'task-conf-1',
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        patient_confirmation_required: true,
        patient_confirmation_status: CareTaskConfirmationStatus.REQUESTED,
      } as CareTask;

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue(taskNeedingConfirmation),
            save: jest.fn().mockImplementation((t) => t),
            getRepository: (entity: any) => ({
              findOne: jest.fn().mockImplementation(() => {
                if (entity === Patient) {
                  return Promise.resolve({
                    patient_id: patientId,
                    user_id: actorPatientA.user_id,
                  });
                }
                return Promise.resolve(null);
              }),
              save: jest.fn(),
              create: (obj: object) => obj,
            }),
            query: jest.fn(),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      const result = await service.patientConfirm(actorPatientA, 'task-conf-1', true);

      expect(result.patient_confirmation_status).toBe(
        CareTaskConfirmationStatus.CONFIRMED,
      );
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'care_task.patient_confirmed',
        }),
      );
    });

    it('rejects caregiver impersonating the patient to confirm a task', async () => {
      const taskNeedingConfirmation = {
        id: 'task-conf-1',
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        patient_confirmation_required: true,
        patient_confirmation_status: CareTaskConfirmationStatus.REQUESTED,
      } as CareTask;

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue(taskNeedingConfirmation),
            getRepository: (entity: any) => ({
              findOne: jest.fn().mockImplementation(() => {
                if (entity === Patient) {
                  return Promise.resolve({
                    patient_id: patientId,
                    user_id: actorPatientA.user_id, // patient's real user_id !== actorCompanionC.user_id
                  });
                }
                return Promise.resolve(null);
              }),
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      await expect(
        service.patientConfirm(actorCompanionC, 'task-conf-1', true),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Revocation and Access lock', () => {
    it('fails closed when caregiver access was revoked', async () => {
      lockAccess.mockRejectedValue(new ForbiddenException('Access revoked'));

      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {};
          return cb(manager as unknown as EntityManager);
        },
      );

      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);

      await expect(
        service.listTasks(actorCompanionC, { patient_id: patientId }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
