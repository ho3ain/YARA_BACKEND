import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import { CareTaskController } from './care-task.controller';
import { CareTaskService } from '../services/care-task.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CareTaskStatus,
  CareTaskPriority,
  CareTaskType,
  CareTaskConfirmationStatus,
} from '../entities/care-task.entity';
import { CreateCareTaskDto } from '../dto/create-care-task.dto';
import { ListCareTasksQueryDto } from '../dto/list-care-tasks-query.dto';

describe('CareTaskController', () => {
  let controller: CareTaskController;
  let service: jest.Mocked<CareTaskService>;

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

  const mockTaskResponse = {
    id: '00000000-0000-4000-8000-000000000001',
    patient_id: 'patient-a-id',
    created_by_user_id: 'user-companion-c',
    assigned_to_user_id: 'user-companion-d',
    task_type: CareTaskType.MEDICATION,
    status: CareTaskStatus.PENDING,
    priority: CareTaskPriority.HIGH,
    title: 'Purchase insulin refill',
    description: 'Pharmacy near medical center',
    due_at: new Date('2026-11-10T09:00:00Z'),
    completed_at: null,
    completed_by_user_id: null,
    related_treatment_id: null,
    related_occurrence_id: null,
    patient_confirmation_required: true,
    patient_confirmation_status: CareTaskConfirmationStatus.REQUESTED,
    created_at: new Date('2026-11-09T08:00:00Z'),
    updated_at: new Date('2026-11-09T08:00:00Z'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CareTaskController],
      providers: [
        {
          provide: CareTaskService,
          useValue: {
            createTask: jest.fn().mockResolvedValue(mockTaskResponse),
            listTasks: jest.fn().mockResolvedValue({ items: [mockTaskResponse], total: 1 }),
            getTask: jest.fn().mockResolvedValue(mockTaskResponse),
            updateTask: jest.fn().mockResolvedValue(mockTaskResponse),
            assignTask: jest.fn().mockResolvedValue({
              ...mockTaskResponse,
              assigned_to_user_id: 'user-companion-d',
            }),
            completeTask: jest.fn().mockResolvedValue({
              ...mockTaskResponse,
              status: CareTaskStatus.COMPLETED,
              completed_by_user_id: 'user-companion-d',
              completed_at: new Date(),
            }),
            cancelTask: jest.fn().mockResolvedValue({
              ...mockTaskResponse,
              status: CareTaskStatus.CANCELLED,
            }),
            patientConfirm: jest.fn().mockResolvedValue({
              ...mockTaskResponse,
              patient_confirmation_status: CareTaskConfirmationStatus.CONFIRMED,
            }),
          },
        },
      ],
    }).compile();

    controller = module.get(CareTaskController);
    service = module.get(CareTaskService);
  });

  describe('create', () => {
    it('passes authenticated actor from JWT decorator and dto to service', async () => {
      const dto: CreateCareTaskDto = {
        patient_id: 'patient-a-id',
        title: 'Purchase insulin refill',
        task_type: CareTaskType.MEDICATION,
        priority: CareTaskPriority.HIGH,
        assigned_to_user_id: 'user-companion-d',
      };

      const result = await controller.create(actorCompanionC, dto, 'key-123');

      expect(service.createTask).toHaveBeenCalledWith(actorCompanionC, {
        ...dto,
        idempotencyKey: 'key-123',
      });
      expect(result.assigned_to_user_id).toBe('user-companion-d');
    });

    it('throws BadRequestException on conflicting idempotency keys', async () => {
      const dto: CreateCareTaskDto = {
        patient_id: 'patient-a-id',
        title: 'Task',
        idempotencyKey: 'body-key',
      };

      await expect(
        controller.create(actorCompanionC, dto, 'header-key'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('list', () => {
    it('cleans invalid patient_id strings and calls service with actor context', async () => {
      const query: ListCareTasksQueryDto = {
        patient_id: 'undefined' as any,
        status: CareTaskStatus.PENDING,
      };

      await controller.list(actorCompanionD, query);

      expect(service.listTasks).toHaveBeenCalledWith(actorCompanionD, {
        status: CareTaskStatus.PENDING,
      });
    });
  });

  describe('assign', () => {
    it('delegates task assignment to service with authenticated actor', async () => {
      const taskId = '00000000-0000-4000-8000-000000000001';
      const result = await controller.assign(
        actorCompanionC,
        taskId,
        { assigned_to_user_id: 'user-companion-d' },
        'idemp-assign-1',
      );

      expect(service.assignTask).toHaveBeenCalledWith(
        actorCompanionC,
        taskId,
        'user-companion-d',
        'idemp-assign-1',
      );
      expect(result.assigned_to_user_id).toBe('user-companion-d');
    });
  });

  describe('complete', () => {
    it('delegates completion with actor attribution', async () => {
      const taskId = '00000000-0000-4000-8000-000000000001';
      const result = await controller.complete(
        actorCompanionD,
        taskId,
        { patient_confirmed: false },
        'idemp-comp-1',
      );

      expect(service.completeTask).toHaveBeenCalledWith(
        actorCompanionD,
        taskId,
        false,
        'idemp-comp-1',
      );
      expect(result.status).toBe(CareTaskStatus.COMPLETED);
      expect(result.completed_by_user_id).toBe('user-companion-d');
    });
  });

  describe('patientConfirm', () => {
    it('delegates patient confirmation to service', async () => {
      const taskId = '00000000-0000-4000-8000-000000000001';
      const result = await controller.patientConfirm(
        actorPatientA,
        taskId,
        { confirmed: true },
        'idemp-conf-1',
      );

      expect(service.patientConfirm).toHaveBeenCalledWith(
        actorPatientA,
        taskId,
        true,
        'idemp-conf-1',
      );
      expect(result.patient_confirmation_status).toBe(
        CareTaskConfirmationStatus.CONFIRMED,
      );
    });
  });
});
