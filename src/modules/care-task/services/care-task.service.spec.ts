import { Test, TestingModule } from '@nestjs/testing';
import { Repository, DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CareTaskService } from './care-task.service';
import { CareTask } from '../entities/care-task.entity';
import {
  CareTaskStatus,
  CareTaskConfirmationStatus,
} from '../entities/care-task.entity';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';

describe('CareTaskService', () => {
  let service: CareTaskService;
  let taskRepo: jest.Mocked<Repository<CareTask>>;
  let patientAccess: jest.Mocked<PatientAccessService>;
  let audit: jest.Mocked<AuditService>;
  let dataSource: jest.Mocked<DataSource>;

  const actor = { user_id: 'caregiver-user-1', role: 'caregiver' };
  const patientId = 'patient-1';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CareTaskService,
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
          },
        },
        {
          provide: AuditService,
          useValue: {
            log: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(CareTaskService);
    taskRepo = module.get(getRepositoryToken(CareTask));
    patientAccess = module.get(PatientAccessService);
    audit = module.get(AuditService);
    dataSource = module.get(DataSource);
  });

  describe('createTask', () => {
    const dto = {
      patient_id: patientId,
      title: 'Measure blood pressure',
      task_type: 'measurement' as const,
      priority: 'high' as const,
    };

    it('creates a task and returns response', async () => {
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      taskRepo.create.mockReturnValue({} as CareTask);
      const saved = { id: 'task-1', ...dto, patient_id: patientId, status: CareTaskStatus.PENDING, created_by_user_id: actor.user_id, assigned_to_user_id: actor.user_id, created_at: new Date(), updated_at: new Date(), description: null, due_at: null, completed_at: null, completed_by_user_id: null, related_treatment_id: null, related_occurrence_id: null, patient_confirmation_required: false, patient_confirmation_status: CareTaskConfirmationStatus.NONE };
      taskRepo.save.mockResolvedValue(saved);
      dataSource.transaction.mockImplementation(async (cb: any) => {
        const manager = {
          create: (cls: any, obj: any) => obj,
          save: (cls: any, obj: any) => saved,
          insert: jest.fn(),
          getRepository: () => ({
            findOne: jest.fn().mockResolvedValue(null),
          }),
        };
        return cb(manager);
      });

      const result = await service.createTask(actor, dto);
      expect(result.id).toBe('task-1');
      expect(result.title).toBe('Measure blood pressure');
      expect(result.status).toBe(CareTaskStatus.PENDING);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'care_task.created' }),
      );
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
    // Access private method via casting
    const serviceAny = service as any;

    it('allows PENDING -> IN_PROGRESS', () => {
      expect(() => serviceAny.validateStatusTransition(CareTaskStatus.PENDING, CareTaskStatus.IN_PROGRESS)).not.toThrow();
    });

    it('rejects COMPLETED -> PENDING', () => {
      expect(() => serviceAny.validateStatusTransition(CareTaskStatus.COMPLETED, CareTaskStatus.PENDING)).toThrow(BadRequestException);
    });

    it('rejects CANCELLED -> COMPLETED', () => {
      expect(() => serviceAny.validateStatusTransition(CareTaskStatus.CANCELLED, CareTaskStatus.COMPLETED)).toThrow(BadRequestException);
    });
  });

  describe('completeTask', () => {
    it('rejects when task already completed', async () => {
      taskRepo.findOne.mockResolvedValue({ id: 'task-1', status: CareTaskStatus.COMPLETED, patient_id: patientId } as CareTask);
      patientAccess.resolvePatientIdForActor.mockResolvedValue(patientId);
      dataSource.transaction.mockImplementation(async (cb: any) => {
        const manager = { findOne: jest.fn().mockResolvedValue({ id: 'task-1', status: CareTaskStatus.COMPLETED, patient_id: patientId } as CareTask) };
        return cb(manager);
      });

      await expect(service.completeTask(actor, 'task-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});

import { BadRequestException, ForbiddenException } from '@nestjs/common';
