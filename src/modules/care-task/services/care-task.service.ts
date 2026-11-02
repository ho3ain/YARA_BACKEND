import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, QueryFailedError } from 'typeorm';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { CareTask } from '../entities/care-task.entity';
import {
  CareTaskStatus,
  CareTaskConfirmationStatus,
} from '../entities/care-task.entity';
import {
  CreateCareTaskDto,
} from '../dto/create-care-task.dto';
import {
  UpdateCareTaskDto,
} from '../dto/update-care-task.dto';
import {
  ListCareTasksQueryDto,
} from '../dto/list-care-tasks-query.dto';
import { CareTaskResponseDto } from '../dto/care-task-response.dto';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import { createHash } from 'crypto';

/**
 * CareTaskService — manages caregiving tasks independent of Reminder Occurrence.
 *
 * Authorization model:
 *   - Actor must be authenticated (JWT).
 *   - Subject (patient) resolved via PatientAccessService.
 *   - Caregiver must have an active relationship with the patient.
 *   - MANAGE_CARE_TASKS permission required to create/assign/modify tasks
 *     on another patient.
 *   - Patients can view their own tasks.
 *   - Task completion requires assignment to the actor or MANAGE_CARE_TASKS.
 *
 * Idempotency:
 *   - createTask accepts an optional idempotency key (via DTO extension or
 *     header handled by middleware). When provided, duplicate requests with
 *     the same key + actor + patient return the original result.
 *   - All mutations run in a transaction with the idempotency record.
 */
@Injectable()
export class CareTaskService {
  constructor(
    @InjectRepository(CareTask)
    private readonly taskRepo: Repository<CareTask>,
    private readonly dataSource: DataSource,
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
  ) {}

  private toResponse(task: CareTask): CareTaskResponseDto {
    return {
      id: task.id,
      patient_id: task.patient_id,
      created_by_user_id: task.created_by_user_id,
      assigned_to_user_id: task.assigned_to_user_id,
      task_type: task.task_type,
      status: task.status,
      priority: task.priority,
      title: task.title,
      description: task.description,
      due_at: task.due_at,
      completed_at: task.completed_at,
      completed_by_user_id: task.completed_by_user_id,
      related_treatment_id: task.related_treatment_id,
      related_occurrence_id: task.related_occurrence_id,
      patient_confirmation_required: task.patient_confirmation_required,
      patient_confirmation_status: task.patient_confirmation_status,
      created_at: task.created_at,
      updated_at: task.updated_at,
    };
  }

  /**
   * Create a new CareTask with idempotency support.
   */
  async createTask(
    actor: { user_id: string; role: string },
    dto: CreateCareTaskDto & { idempotencyKey?: string },
  ): Promise<CareTaskResponseDto> {
    // Resolve subject (patient) with authorization
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.MANAGE_CARE_TASKS,
    );

    // Idempotency check
    if (dto.idempotencyKey) {
      const keyHash = createHash('sha256')
        .update(`${actor.user_id}:create-task:${dto.idempotencyKey}`)
        .digest('hex');
      const existing = await this.dataSource
        .getRepository(ApiIdempotencyKey)
        .findOne({ where: { key: keyHash } });
      if (existing) {
        const existingTask = await this.taskRepo.findOne({
          where: { id: (existing.response as { taskId?: string })?.taskId },
        });
        if (existingTask) {
          return this.toResponse(existingTask);
        }
      }
    }

    return this.dataSource.transaction(async (manager) => {
      const task = manager.create(CareTask, {
        patient_id: patientId,
        created_by_user_id: actor.user_id,
        assigned_to_user_id: actor.user_id, // creator is default assignee
        title: dto.title,
        description: dto.description ?? null,
        task_type: dto.task_type ?? 'general',
        status: CareTaskStatus.PENDING,
        priority: dto.priority ?? 'normal',
        due_at: dto.due_at ? new Date(dto.due_at) : null,
        patient_confirmation_required: dto.patient_confirmation_required ?? false,
        patient_confirmation_status: CareTaskConfirmationStatus.NONE,
        related_occurrence_id: dto.related_occurrence_id ?? null,
      });

      const saved = await manager.save(task);

      // Save idempotency record within same transaction
      if (dto.idempotencyKey) {
        const keyHash = createHash('sha256')
          .update(`${actor.user_id}:create-task:${dto.idempotencyKey}`)
          .digest('hex');
        await manager.insert(ApiIdempotencyKey, {
          key: keyHash,
          user_id: actor.user_id,
          endpoint: `POST /care-tasks#${patientId}`,
          response: { taskId: saved.id } as never,
        });
      }

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.created',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: patientId,
          title: saved.title,
          task_type: saved.task_type,
          assigned_to: saved.assigned_to_user_id,
        },
      });

      return this.toResponse(saved);
    });
  }

  /**
   * List tasks with optional filters.
   * Access is scoped to the actor's permitted patients.
   */
  async listTasks(
    actor: { user_id: string; role: string },
    query: ListCareTasksQueryDto,
  ): Promise<{ items: CareTaskResponseDto[]; total: number }> {
    // If patient_id is specified, enforce authorization
    let effectivePatientId: string | undefined;
    if (query.patient_id) {
      effectivePatientId = await this.patientAccess.resolvePatientIdForActor(
        actor,
        query.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
    }

    const qb = this.taskRepo.createQueryBuilder('task');

    if (effectivePatientId) {
      qb.andWhere('task.patient_id = :pid', { pid: effectivePatientId });
    }

    if (query.status) {
      qb.andWhere('task.status = :status', { status: query.status });
    }
    if (query.task_type) {
      qb.andWhere('task.task_type = :type', { type: query.task_type });
    }
    if (query.assigned_to_user_id) {
      qb.andWhere('task.assigned_to_user_id = :aid', {
        aid: query.assigned_to_user_id,
      });
    }
    if (query.due_before) {
      qb.andWhere('task.due_at <= :db', { db: new Date(query.due_before) });
    }
    if (query.due_after) {
      qb.andWhere('task.due_at >= :da', { da: new Date(query.due_after) });
    }

    // For non-admin actors without explicit patient filter, scope to their
    // relationships is handled at controller level (must pass patient_id).
    if (actor.role !== 'admin' && actor.role !== 'super_admin') {
      if (!query.patient_id) {
        qb.andWhere('1 = 0'); // no patient filter = no results
      }
    }

    qb.orderBy('task.created_at', 'DESC');

    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    qb.skip((page - 1) * limit).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items: items.map((t) => this.toResponse(t)),
      total,
    };
  }

  /**
   * Get a single task by id with authorization check.
   */
  async getTask(
    actor: { user_id: string; role: string },
    taskId: string,
  ): Promise<CareTaskResponseDto> {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) {
      throw new NotFoundException('Task not found');
    }

    await this.patientAccess.resolvePatientIdForActor(
      actor,
      task.patient_id,
      CaregiverPermission.MANAGE_CARE_TASKS,
    );

    return this.toResponse(task);
  }

  /**
   * Update a task with optimistic concurrency via status transition validation.
   */
  async updateTask(
    actor: { user_id: string; role: string },
    taskId: string,
    dto: UpdateCareTaskDto,
  ): Promise<CareTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(CareTask, { where: { id: taskId } });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.resolvePatientIdForActor(
        actor,
        task.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      const oldStatus = task.status;

      if (dto.status !== undefined) {
        this.validateStatusTransition(task.status, dto.status);
        task.status = dto.status;
      }

      if (dto.title !== undefined) task.title = dto.title;
      if (dto.description !== undefined) task.description = dto.description;
      if (dto.task_type !== undefined) task.task_type = dto.task_type;
      if (dto.priority !== undefined) task.priority = dto.priority;
      if (dto.due_at !== undefined)
        task.due_at = dto.due_at ? new Date(dto.due_at) : null;
      if (dto.patient_confirmation_required !== undefined)
        task.patient_confirmation_required = dto.patient_confirmation_required;
      if (dto.related_occurrence_id !== undefined)
        task.related_occurrence_id = dto.related_occurrence_id;

      // Auto-set completed_at when status becomes completed
      if (
        dto.status === CareTaskStatus.COMPLETED &&
        task.status !== CareTaskStatus.COMPLETED &&
        dto.status !== oldStatus
      ) {
        task.completed_at = new Date();
        task.completed_by_user_id = actor.user_id;
      } else if (
        dto.status !== undefined &&
        dto.status !== CareTaskStatus.COMPLETED &&
        task.completed_at
      ) {
        task.completed_at = null;
        task.completed_by_user_id = null;
      }

      const saved = await manager.save(task);

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.updated',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: saved.patient_id,
          old_status: oldStatus,
          new_status: saved.status,
          changed_fields: Object.keys(dto),
        },
      });

      return this.toResponse(saved);
    });
  }

  /**
   * Assign or reassign a task to a different caregiver.
   */
  async assignTask(
    actor: { user_id: string; role: string },
    taskId: string,
    assignedToUserId: string,
  ): Promise<CareTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(CareTask, { where: { id: taskId } });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.resolvePatientIdForActor(
        actor,
        task.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      const previousAssignee = task.assigned_to_user_id;
      task.assigned_to_user_id = assignedToUserId;
      const saved = await manager.save(task);

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.assigned',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: saved.patient_id,
          assigned_to: assignedToUserId,
          previous_assignee,
        },
      });

      return this.toResponse(saved);
    });
  }

  /**
   * Complete a task. The actor must be the assigned caregiver or have
   * MANAGE_CARE_TASKS on the patient.
   */
  async completeTask(
    actor: { user_id: string; role: string },
    taskId: string,
    patientConfirmed?: boolean,
  ): Promise<CareTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(CareTask, { where: { id: taskId } });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.resolvePatientIdForActor(
        actor,
        task.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      if (task.status === CareTaskStatus.COMPLETED) {
        throw new BadRequestException('Task is already completed');
      }
      if (task.status === CareTaskStatus.CANCELLED) {
        throw new BadRequestException('Cannot complete a cancelled task');
      }
      if (task.status === CareTaskStatus.EXPIRED) {
        throw new BadRequestException('Cannot complete an expired task');
      }

      // If patient confirmation is required, the patient must confirm first
      if (
        task.patient_confirmation_required &&
        task.patient_confirmation_status !== CareTaskConfirmationStatus.CONFIRMED
      ) {
        if (!patientConfirmed) {
          throw new BadRequestException(
            'Patient confirmation required before task completion',
          );
        }
        task.patient_confirmation_status = CareTaskConfirmationStatus.CONFIRMED;
      }

      task.status = CareTaskStatus.COMPLETED;
      task.completed_at = new Date();
      task.completed_by_user_id = actor.user_id;

      const saved = await manager.save(task);

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.completed',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: saved.patient_id,
          completed_by: actor.user_id,
          patient_confirmed: patientConfirmed ?? false,
        },
      });

      return this.toResponse(saved);
    });
  }

  /**
   * Cancel a task.
   */
  async cancelTask(
    actor: { user_id: string; role: string },
    taskId: string,
  ): Promise<CareTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(CareTask, { where: { id: taskId } });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.resolvePatientIdForActor(
        actor,
        task.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      if (task.status === CareTaskStatus.COMPLETED) {
        throw new BadRequestException('Cannot cancel a completed task');
      }
      if (task.status === CareTaskStatus.CANCELLED) {
        throw new BadRequestException('Task is already cancelled');
      }

      task.status = CareTaskStatus.CANCELLED;
      const saved = await manager.save(task);

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.cancelled',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: saved.patient_id,
          previous_status: task.status,
        },
      });

      return this.toResponse(saved);
    });
  }

  /**
   * Patient confirms (or rejects) a task that requires confirmation.
   */
  async patientConfirm(
    actor: { user_id: string; role: string },
    taskId: string,
    confirmed: boolean,
  ): Promise<CareTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(CareTask, { where: { id: taskId } });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      // Patient must be the subject (or self)
      await this.patientAccess.resolvePatientIdForActor(
        actor,
        task.patient_id,
      ); // no extra permission — self-access

      if (!task.patient_confirmation_required) {
        throw new BadRequestException('This task does not require confirmation');
      }
      if (task.status === CareTaskStatus.COMPLETED) {
        throw new BadRequestException('Task is already completed');
      }

      task.patient_confirmation_status = confirmed
        ? CareTaskConfirmationStatus.CONFIRMED
        : CareTaskConfirmationStatus.REJECTED;

      const saved = await manager.save(task);

      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: confirmed
          ? 'care_task.patient_confirmed'
          : 'care_task.patient_rejected',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: saved.patient_id,
          confirmed,
        },
      });

      return this.toResponse(saved);
    });
  }

  private validateStatusTransition(
    from: CareTaskStatus,
    to: CareTaskStatus,
  ): void {
    const valid: Record<CareTaskStatus, CareTaskStatus[]> = {
      [CareTaskStatus.PENDING]: [
        CareTaskStatus.ACCEPTED,
        CareTaskStatus.IN_PROGRESS,
        CareTaskStatus.CANCELLED,
        CareTaskStatus.EXPIRED,
      ],
      [CareTaskStatus.ACCEPTED]: [
        CareTaskStatus.IN_PROGRESS,
        CareTaskStatus.CANCELLED,
        CareTaskStatus.EXPIRED,
      ],
      [CareTaskStatus.IN_PROGRESS]: [
        CareTaskStatus.COMPLETED,
        CareTaskStatus.CANCELLED,
        CareTaskStatus.EXPIRED,
      ],
      [CareTaskStatus.COMPLETED]: [],
      [CareTaskStatus.CANCELLED]: [],
      [CareTaskStatus.EXPIRED]: [],
    };

    if (!valid[from]?.includes(to)) {
      throw new BadRequestException(
        `Invalid status transition from ${from} to ${to}`,
      );
    }
  }
}
