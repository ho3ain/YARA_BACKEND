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
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';

describe('CareTaskService', () => {
  let service: CareTaskService;
  let taskRepo: jest.Mocked<Repository<CareTask>>;
  let patientAccess: jest.Mocked<PatientAccessService>;
  let auditLog: jest.Mock;
  let lockAccess: jest.Mock;
  let dataSource: jest.Mocked<DataSource>;

  const actor: AuthenticatedUser = {
    sub: 'caregiver-user-1',
    user_id: 'caregiver-user-1',
    role: UserRole.CAREGIVER,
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
          useValue: { encrypt: jest.fn(), decrypt: jest.fn() },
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
        created_by_user_id: actor.user_id,
        assigned_to_user_id: actor.user_id,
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

      const result = await service.createTask(actor, dto);
      expect(result.id).toBe('task-1');
      expect(result.title).toBe('Measure blood pressure');
      expect(result.status).toBe(CareTaskStatus.PENDING);
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'care_task.created' }),
      );
    });

    it('creates an appointment task assigned to a specific care circle member', async () => {
      const apptDto = {
        patient_id: patientId,
        title: 'Doctor Consultation',
        task_type: CareTaskType.APPOINTMENT,
        priority: CareTaskPriority.NORMAL,
        assigned_to_user_id: 'companion-user-2',
      };
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      taskRepo.create.mockReturnValue({} as CareTask);
      const saved = {
        id: 'task-appt-1',
        ...apptDto,
        patient_id: patientId,
        status: CareTaskStatus.PENDING,
        created_by_user_id: actor.user_id,
        assigned_to_user_id: 'companion-user-2',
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

      const result = await service.createTask(actor, apptDto);
      expect(result.id).toBe('task-appt-1');
      expect(result.task_type).toBe(CareTaskType.APPOINTMENT);
      expect(result.assigned_to_user_id).toBe('companion-user-2');
    });

    it('rejects when actor lacks access to patient', async () => {
      patientAccess.resolvePatientIdForActor.mockRejectedValue(
        new ForbiddenException('Caregiver not linked to patient'),
      );
      await expect(service.createTask(actor, dto)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('validateStatusTransition', () => {
    // Directly exercise transition validation without weakening its public API.
    it('allows PENDING -> IN_PROGRESS', () => {
      expect(() =>
        service['validateStatusTransition'](
          CareTaskStatus.PENDING,
          CareTaskStatus.IN_PROGRESS,
        ),
      ).not.toThrow();
    });

    it('rejects COMPLETED -> PENDING', () => {
      expect(() =>
        service['validateStatusTransition'](
          CareTaskStatus.COMPLETED,
          CareTaskStatus.PENDING,
        ),
      ).toThrow(BadRequestException);
    });

    it('rejects CANCELLED -> COMPLETED', () => {
      expect(() =>
        service['validateStatusTransition'](
          CareTaskStatus.CANCELLED,
          CareTaskStatus.COMPLETED,
        ),
      ).toThrow(BadRequestException);
    });
  });

  describe('completeTask', () => {
    it('idempotently returns an already completed task after rechecking access', async () => {
      taskRepo.findOne.mockResolvedValue({
        id: 'task-1',
        status: CareTaskStatus.COMPLETED,
        patient_id: patientId,
      } as CareTask);
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      dataSource.transaction.mockImplementation(
        async (
          first:
            IsolationLevel | ((manager: EntityManager) => Promise<unknown>),
          second?: (manager: EntityManager) => Promise<unknown>,
        ) => {
          const cb = typeof first === 'function' ? first : second;
          if (!cb) throw new Error('Transaction callback is required');
          const manager = {
            findOne: jest.fn().mockResolvedValue({
              id: 'task-1',
              status: CareTaskStatus.COMPLETED,
              patient_id: patientId,
            }),
          };
          return cb(manager as unknown as EntityManager);
        },
      );

      await expect(
        service.completeTask(actor, 'task-1'),
      ).resolves.toMatchObject({
        id: 'task-1',
        status: CareTaskStatus.COMPLETED,
      });
      expect(lockAccess).toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });
  });
});

import { BadRequestException, ForbiddenException } from '@nestjs/common';
