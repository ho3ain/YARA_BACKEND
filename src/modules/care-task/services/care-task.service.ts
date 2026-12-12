import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { CareTask } from '../entities/care-task.entity';
import {
  CareTaskStatus,
  CareTaskConfirmationStatus,
  CareTaskPriority,
  CareTaskType,
} from '../entities/care-task.entity';
import { CreateCareTaskDto } from '../dto/create-care-task.dto';
import { UpdateCareTaskDto } from '../dto/update-care-task.dto';
import { ListCareTasksQueryDto } from '../dto/list-care-tasks-query.dto';
import { CareTaskResponseDto } from '../dto/care-task-response.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { CareCircleLifecycleNotifier } from '../../notification/services/care-circle-lifecycle-notifier.service';
import { createHash } from 'crypto';

type SerializedTaskResponse = Omit<
  CareTaskResponseDto,
  'due_at' | 'completed_at' | 'created_at' | 'updated_at'
> & {
  due_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

function recordValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}
function dateString(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}
function enumValue<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === 'string' && values.some((option) => option === value);
}
function isSerializedTaskResponse(
  value: unknown,
): value is SerializedTaskResponse {
  if (!recordValue(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.patient_id === 'string' &&
    typeof value.created_by_user_id === 'string' &&
    typeof value.assigned_to_user_id === 'string' &&
    enumValue(Object.values(CareTaskType), value.task_type) &&
    enumValue(Object.values(CareTaskStatus), value.status) &&
    enumValue(Object.values(CareTaskPriority), value.priority) &&
    typeof value.title === 'string' &&
    nullableString(value.description) &&
    (value.due_at === null || dateString(value.due_at)) &&
    (value.completed_at === null || dateString(value.completed_at)) &&
    nullableString(value.completed_by_user_id) &&
    nullableString(value.related_treatment_id) &&
    nullableString(value.related_occurrence_id) &&
    typeof value.patient_confirmation_required === 'boolean' &&
    enumValue(
      Object.values(CareTaskConfirmationStatus),
      value.patient_confirmation_status,
    ) &&
    dateString(value.created_at) &&
    dateString(value.updated_at)
  );
}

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
 *   - createTask accepts an optional idempotency key (DTO or controller header).
 *     Matching retries are reauthorized; changed payloads conflict.
 *   - All mutations accept optional actor/operation-scoped idempotency keys.
 *     Mutation snapshots are encrypted, stored atomically with the audit and
 *     replayed only after current subject authorization is revalidated.
 */
@Injectable()
export class CareTaskService {
  constructor(
    @InjectRepository(CareTask)
    private readonly taskRepo: Repository<CareTask>,
    private readonly dataSource: DataSource,
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly notifier: CareCircleLifecycleNotifier,
  ) {}

  /** Retry only transactions PostgreSQL has rolled back for serialization or
   * deadlock. There are no external side effects inside these transactions;
   * ordinary authorization/validation/audit failures are never retried. */
  private async transactionWithRetry<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const maxAttempts = 3;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.dataSource.transaction(work);
      } catch (error: unknown) {
        const driverError: unknown =
          error instanceof QueryFailedError ? error.driverError : error;
        const code =
          driverError &&
          typeof driverError === 'object' &&
          'code' in driverError
            ? driverError.code
            : undefined;
        if ((code !== '40P01' && code !== '40001') || attempt >= maxAttempts)
          throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, attempt * 25));
      }
    }
  }

  private deserializeSnapshot(
    ciphertext: string,
    task: CareTask,
  ): CareTaskResponseDto {
    let value: unknown;
    try {
      value = JSON.parse(this.encryption.decrypt(ciphertext));
    } catch {
      throw new ConflictException(
        'Stored idempotent task response cannot be recovered',
      );
    }
    if (
      !isSerializedTaskResponse(value) ||
      value.id !== task.id ||
      value.patient_id !== task.patient_id
    ) {
      throw new ConflictException('Stored idempotent task response is invalid');
    }
    return {
      ...value,
      due_at: value.due_at === null ? null : new Date(value.due_at),
      completed_at:
        value.completed_at === null ? null : new Date(value.completed_at),
      created_at: new Date(value.created_at),
      updated_at: new Date(value.updated_at),
    };
  }

  /** Must be called after locking/revalidating the subject relationship.
   * Only a hash and encrypted response are persisted; no title/description is
   * duplicated in plaintext in the idempotency table. */
  private async idempotentMutation(
    manager: EntityManager,
    actor: AuthenticatedUser,
    task: CareTask,
    operation: string,
    input: Record<string, unknown>,
    key: string | undefined,
    work: () => Promise<CareTaskResponseDto>,
  ): Promise<CareTaskResponseDto> {
    if (key === undefined) return work();
    const keyHash = createHash('sha256')
      .update(JSON.stringify([actor.user_id, operation, key]))
      .digest('hex');
    const canonicalInput = Object.fromEntries(
      Object.entries(input).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    );
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([task.id, canonicalInput]))
      .digest('hex');
    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [keyHash],
    );
    const repo = manager.getRepository(ApiIdempotencyKey);
    const existing = await repo.findOne({ where: { key: keyHash } });
    if (existing) {
      const stored: unknown = existing.response;
      if (
        existing.user_id !== actor.user_id ||
        existing.endpoint !== operation ||
        !recordValue(stored) ||
        stored.fingerprint !== fingerprint ||
        typeof stored.ciphertext !== 'string'
      ) {
        throw new ConflictException(
          'Idempotency key reused with a different request',
        );
      }
      return this.deserializeSnapshot(stored.ciphertext, task);
    }
    const response = await work();
    await repo.save(
      repo.create({
        key: keyHash,
        user_id: actor.user_id,
        endpoint: operation,
        response: {
          fingerprint,
          ciphertext: this.encryption.encrypt(JSON.stringify(response)),
        },
      }),
    );
    return response;
  }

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
      description: task.description ?? null,
      due_at: task.due_at ?? null,
      completed_at: task.completed_at ?? null,
      completed_by_user_id: task.completed_by_user_id ?? null,
      related_treatment_id: task.related_treatment_id ?? null,
      related_occurrence_id: task.related_occurrence_id ?? null,
      patient_confirmation_required: task.patient_confirmation_required,
      patient_confirmation_status: task.patient_confirmation_status,
      created_at: task.created_at,
      updated_at: task.updated_at,
    };
  }

  private async assertOccurrenceOwnership(
    manager: EntityManager,
    patientId: string,
    occurrenceId?: string | null,
  ) {
    if (!occurrenceId) return;
    const occurrence = await manager.getRepository(ReminderOccurrence).findOne({
      where: { occurrence_id: occurrenceId, patient_id: patientId },
    });
    if (!occurrence)
      throw new NotFoundException('Reminder occurrence not found for patient');
  }

  /** Create and audit atomically; advisory locking serializes equal retry keys. */
  async createTask(
    actor: AuthenticatedUser,
    dto: CreateCareTaskDto & { idempotencyKey?: string },
  ): Promise<CareTaskResponseDto> {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.MANAGE_CARE_TASKS,
    );
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          patient_id: patientId,
          title: dto.title,
          description: dto.description ?? null,
          task_type: dto.task_type ?? CareTaskType.GENERAL,
          priority: dto.priority ?? CareTaskPriority.NORMAL,
          due_at: dto.due_at ?? null,
          patient_confirmation_required:
            dto.patient_confirmation_required ?? false,
          related_occurrence_id: dto.related_occurrence_id ?? null,
        }),
      )
      .digest('hex');
    const keyHash = dto.idempotencyKey
      ? createHash('sha256')
          .update(`${actor.user_id}:create-task:${dto.idempotencyKey}`)
          .digest('hex')
      : null;

    return this.transactionWithRetry(async (manager) => {
      // Even a replay must recheck the live Connection/consent before returning.
      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        patientId,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
      await this.assertOccurrenceOwnership(
        manager,
        patientId,
        dto.related_occurrence_id,
      );
      if (keyHash) {
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [keyHash],
        );
        const existing = await manager
          .getRepository(ApiIdempotencyKey)
          .findOne({ where: { key: keyHash } });
        if (existing) {
          const response: unknown = existing.response;
          if (
            existing.user_id !== actor.user_id ||
            existing.endpoint !== `POST /care-tasks#${patientId}` ||
            !recordValue(response) ||
            response.fingerprint !== fingerprint ||
            typeof response.taskId !== 'string'
          ) {
            throw new ConflictException(
              'Idempotency key reused with a different request',
            );
          }
          const original = await manager.getRepository(CareTask).findOne({
            where: { id: response.taskId, patient_id: patientId },
          });
          if (!original)
            throw new ConflictException(
              'Idempotent task is no longer available',
            );
          // Historical create keys had only a resource pointer; preserve their
          // live-resource replay, while newly stored keys return a snapshot.
          return typeof response.ciphertext === 'string'
            ? this.deserializeSnapshot(response.ciphertext, original)
            : this.toResponse(original);
        }
      }
      const task = manager.create(CareTask, {
        patient_id: patientId,
        created_by_user_id: actor.user_id,
        assigned_to_user_id: dto.assigned_to_user_id ?? actor.user_id,
        title: dto.title,
        description: dto.description ?? null,
        task_type: dto.task_type ?? CareTaskType.GENERAL,
        status: CareTaskStatus.PENDING,
        priority: dto.priority ?? CareTaskPriority.NORMAL,
        due_at: dto.due_at ? new Date(dto.due_at) : null,
        patient_confirmation_required:
          dto.patient_confirmation_required ?? false,
        patient_confirmation_status: dto.patient_confirmation_required
          ? CareTaskConfirmationStatus.REQUESTED
          : CareTaskConfirmationStatus.NONE,
        related_occurrence_id: dto.related_occurrence_id ?? null,
      });
      const saved = await manager.save(task);
      if (keyHash) {
        const repo = manager.getRepository(ApiIdempotencyKey);
        await repo.save(
          repo.create({
            key: keyHash,
            user_id: actor.user_id,
            endpoint: `POST /care-tasks#${patientId}`,
            response: {
              taskId: saved.id,
              fingerprint,
              ciphertext: this.encryption.encrypt(
                JSON.stringify(this.toResponse(saved)),
              ),
            },
          }),
        );
      }
      await this.audit.log({
        entityType: 'care_task',
        entityId: saved.id,
        action: 'care_task.created',
        userId: actor.user_id,
        entityManager: manager,
        payload: {
          patient_id: patientId,
          task_type: saved.task_type,
          assigned_to: saved.assigned_to_user_id,
        },
      });
      return this.toResponse(saved);
    }).then(async (response) => {
      if (response.assigned_to_user_id !== actor.user_id) {
        await this.notifier.notify({
          userId: response.assigned_to_user_id,
          event: 'care_task.assigned',
          subject: 'وظیفهٔ مراقبتی جدید',
          body: 'یک وظیفهٔ مراقبتی به شما محول شد.',
          entityId: response.id,
          patientId: response.patient_id,
          counterpartUserId: actor.user_id,
        });
      }
      return response;
    });
  }

  /**
   * List tasks with optional filters.
   * Access is scoped to the actor's permitted patients.
   */
  async listTasks(
    actor: AuthenticatedUser,
    query: ListCareTasksQueryDto,
  ): Promise<{ items: CareTaskResponseDto[]; total: number }> {
    // No role, including admin, receives an unscoped cross-patient listing.
    const effectivePatientId =
      await this.patientAccess.resolvePatientIdForActor(
        actor,
        query.patient_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
    return this.transactionWithRetry(async (manager) => {
      // Hold the same live relationship and consent read locks as writes so
      // a revoke that wins before the query cannot race an already-approved
      // list into returning data afterwards.
      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        effectivePatientId,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
      const qb = manager.getRepository(CareTask).createQueryBuilder('task');
      qb.andWhere('task.patient_id = :pid', { pid: effectivePatientId });

      if (query.status)
        qb.andWhere('task.status = :status', { status: query.status });
      if (query.task_type)
        qb.andWhere('task.task_type = :type', { type: query.task_type });
      if (query.assigned_to_user_id)
        qb.andWhere('task.assigned_to_user_id = :aid', {
          aid: query.assigned_to_user_id,
        });
      if (query.due_before)
        qb.andWhere('task.due_at <= :db', { db: new Date(query.due_before) });
      if (query.due_after)
        qb.andWhere('task.due_at >= :da', { da: new Date(query.due_after) });
      qb.orderBy('task.created_at', 'DESC');
      const page = query.page ?? 1;
      const limit = Math.min(query.limit ?? 20, 100);
      qb.skip((page - 1) * limit).take(limit);
      const [items, total] = await qb.getManyAndCount();
      await this.audit.log({
        entityType: 'patient',
        entityId: effectivePatientId,
        action: 'care_task.listed',
        userId: actor.user_id,
        entityManager: manager,
        payload: { count: items.length },
      });
      return { items: items.map((task) => this.toResponse(task)), total };
    });
  }

  /**
   * Get a single task by id with authorization check.
   */
  async getTask(
    actor: AuthenticatedUser,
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

    return this.transactionWithRetry(async (manager) => {
      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        task.patient_id,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
      const current = await manager.getRepository(CareTask).findOne({
        where: { id: taskId, patient_id: task.patient_id },
      });
      if (!current) throw new NotFoundException('Task not found');
      await this.audit.log({
        entityType: 'care_task',
        entityId: current.id,
        action: 'care_task.viewed',
        userId: actor.user_id,
        entityManager: manager,
        payload: { patient_id: current.patient_id },
      });
      return this.toResponse(current);
    });
  }

  /**
   * Update a task under a row lock with status-transition validation.
   */
  async updateTask(
    actor: AuthenticatedUser,
    taskId: string,
    dto: UpdateCareTaskDto,
    idempotencyKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.transactionWithRetry(async (manager) => {
      const task = await manager.findOne(CareTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      const actorKind = await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        task.patient_id,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      return this.idempotentMutation(
        manager,
        actor,
        task,
        'PUT /care-tasks/:id',
        { ...dto },
        idempotencyKey,
        async () => {
          const oldStatus = task.status;
          if (
            [
              CareTaskStatus.COMPLETED,
              CareTaskStatus.CANCELLED,
              CareTaskStatus.EXPIRED,
            ].includes(task.status)
          ) {
            throw new BadRequestException('A terminal task cannot be modified');
          }
          if (dto.status === CareTaskStatus.COMPLETED) {
            throw new BadRequestException(
              'Use the complete endpoint to preserve patient confirmation',
            );
          }
          if (
            actorKind !== 'patient' &&
            task.patient_confirmation_required &&
            dto.patient_confirmation_required === false
          ) {
            throw new ForbiddenException(
              'Only the patient may disable required confirmation',
            );
          }
          await this.assertOccurrenceOwnership(
            manager,
            task.patient_id,
            dto.related_occurrence_id,
          );
          const changesPatientReview = [
            'title',
            'description',
            'task_type',
            'priority',
            'due_at',
            'related_occurrence_id',
          ].some(
            (field) => dto[field as keyof UpdateCareTaskDto] !== undefined,
          );
          if (dto.patient_confirmation_required === false) {
            task.patient_confirmation_status = CareTaskConfirmationStatus.NONE;
          } else if (
            dto.patient_confirmation_required === true &&
            !task.patient_confirmation_required
          ) {
            task.patient_confirmation_status =
              CareTaskConfirmationStatus.REQUESTED;
          } else if (
            task.patient_confirmation_required &&
            changesPatientReview &&
            task.patient_confirmation_status ===
              CareTaskConfirmationStatus.CONFIRMED
          ) {
            task.patient_confirmation_status =
              CareTaskConfirmationStatus.REQUESTED;
          }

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
            task.patient_confirmation_required =
              dto.patient_confirmation_required;
          if (dto.related_occurrence_id !== undefined)
            task.related_occurrence_id = dto.related_occurrence_id;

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
        },
      );
    });
  }

  /**
   * Assign or reassign a task to a different caregiver.
   */
  async assignTask(
    actor: AuthenticatedUser,
    taskId: string,
    assignedToUserId: string,
    idempotencyKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.transactionWithRetry(async (manager) => {
      const task = await manager.findOne(CareTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      // Acquire both relationship/consent locks in a stable order regardless
      // of who initiated a cross-assignment. This prevents opposite actor /
      // assignee order from introducing a lock cycle around revocation.
      for (const userId of [
        ...new Set([actor.user_id, assignedToUserId]),
      ].sort()) {
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          task.patient_id,
          userId,
          CaregiverPermission.MANAGE_CARE_TASKS,
        );
      }
      return this.idempotentMutation(
        manager,
        actor,
        task,
        'POST /care-tasks/:id/assign',
        { assigned_to_user_id: assignedToUserId },
        idempotencyKey,
        async () => {
          if (task.assigned_to_user_id === assignedToUserId)
            return this.toResponse(task);
          if (
            [
              CareTaskStatus.COMPLETED,
              CareTaskStatus.CANCELLED,
              CareTaskStatus.EXPIRED,
            ].includes(task.status)
          ) {
            throw new BadRequestException(
              'A terminal task cannot be reassigned',
            );
          }
          const previousAssignee = task.assigned_to_user_id;
          task.assigned_to_user_id = assignedToUserId;
          if (
            task.patient_confirmation_required &&
            task.patient_confirmation_status ===
              CareTaskConfirmationStatus.CONFIRMED
          ) {
            task.patient_confirmation_status =
              CareTaskConfirmationStatus.REQUESTED;
          }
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
              previous_assignee: previousAssignee,
            },
          });

          return this.toResponse(saved);
        },
      );
    }).then(async (response) => {
      if (response.assigned_to_user_id !== actor.user_id) {
        await this.notifier.notify({
          userId: response.assigned_to_user_id,
          event: 'care_task.assigned',
          subject: 'وظیفهٔ مراقبتی جدید',
          body: 'یک وظیفهٔ مراقبتی به شما محول شد.',
          entityId: response.id ?? taskId,
          patientId: response.patient_id,
          counterpartUserId: actor.user_id,
        });
      }
      return response;
    });
  }

  /**
   * Complete a task. The actor must be the assigned caregiver or have
   * MANAGE_CARE_TASKS on the patient.
   */
  async completeTask(
    actor: AuthenticatedUser,
    taskId: string,
    patientConfirmed?: boolean,
    idempotencyKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.transactionWithRetry(async (manager) => {
      const task = await manager.findOne(CareTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        task.patient_id,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      return this.idempotentMutation(
        manager,
        actor,
        task,
        'POST /care-tasks/:id/complete',
        { patient_confirmed: patientConfirmed ?? false },
        idempotencyKey,
        async () => {
          if (patientConfirmed)
            throw new ForbiddenException(
              'Patient confirmation must be performed by the patient',
            );
          if (task.status === CareTaskStatus.COMPLETED)
            return this.toResponse(task);
          if (task.status === CareTaskStatus.CANCELLED) {
            throw new BadRequestException('Cannot complete a cancelled task');
          }
          if (task.status === CareTaskStatus.EXPIRED) {
            throw new BadRequestException('Cannot complete an expired task');
          }

          // If patient confirmation is required, the patient must confirm first
          if (
            task.patient_confirmation_required &&
            task.patient_confirmation_status !==
              CareTaskConfirmationStatus.CONFIRMED
          ) {
            throw new BadRequestException(
              'Patient confirmation required before task completion',
            );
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
              patient_confirmed:
                task.patient_confirmation_status ===
                CareTaskConfirmationStatus.CONFIRMED,
            },
          });

          return this.toResponse(saved);
        },
      );
    }).then(async (response) => {
      if (response.created_by_user_id !== actor.user_id) {
        await this.notifier.notify({
          userId: response.created_by_user_id,
          event: 'care_task.completed',
          subject: 'وظیفهٔ مراقبتی انجام شد',
          body: 'یک وظیفهٔ مراقبتی که ساخته بودید انجام شد.',
          entityId: response.id ?? taskId,
          patientId: response.patient_id,
          counterpartUserId: actor.user_id,
        });
      }
      return response;
    });
  }

  /**
   * Cancel a task.
   */
  async cancelTask(
    actor: AuthenticatedUser,
    taskId: string,
    idempotencyKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.transactionWithRetry(async (manager) => {
      const task = await manager.findOne(CareTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        task.patient_id,
        actor.user_id,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );

      return this.idempotentMutation(
        manager,
        actor,
        task,
        'POST /care-tasks/:id/cancel',
        {},
        idempotencyKey,
        async () => {
          if (task.status === CareTaskStatus.COMPLETED) {
            throw new BadRequestException('Cannot cancel a completed task');
          }
          if (task.status === CareTaskStatus.CANCELLED)
            return this.toResponse(task);
          if (task.status === CareTaskStatus.EXPIRED)
            throw new BadRequestException('Cannot cancel an expired task');

          const previousStatus = task.status;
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
              previous_status: previousStatus,
            },
          });

          return this.toResponse(saved);
        },
      );
    }).then(async (response) => {
      const otherParty =
        actor.user_id === response.created_by_user_id
          ? response.assigned_to_user_id
          : response.created_by_user_id;
      if (otherParty !== actor.user_id) {
        await this.notifier.notify({
          userId: otherParty,
          event: 'care_task.cancelled',
          subject: 'وظیفهٔ مراقبتی لغو شد',
          body: 'یک وظیفهٔ مراقبتی لغو شد.',
          entityId: response.id ?? taskId,
          patientId: response.patient_id,
          counterpartUserId: actor.user_id,
        });
      }
      return response;
    });
  }

  /**
   * Patient confirms (or rejects) a task that requires confirmation.
   */
  async patientConfirm(
    actor: AuthenticatedUser,
    taskId: string,
    confirmed: boolean,
    idempotencyKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.transactionWithRetry(async (manager) => {
      const task = await manager.findOne(CareTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) {
        throw new NotFoundException('Task not found');
      }

      // A linked caregiver is never allowed to impersonate the subject.
      const patient = await manager
        .getRepository(Patient)
        .findOne({ where: { patient_id: task.patient_id } });
      if (!patient || patient.user_id !== actor.user_id) {
        throw new ForbiddenException('Only the patient may confirm this task');
      }

      return this.idempotentMutation(
        manager,
        actor,
        task,
        'POST /care-tasks/:id/confirm',
        { confirmed },
        idempotencyKey,
        async () => {
          if (!task.patient_confirmation_required) {
            throw new BadRequestException(
              'This task does not require confirmation',
            );
          }
          if (
            [
              CareTaskStatus.COMPLETED,
              CareTaskStatus.CANCELLED,
              CareTaskStatus.EXPIRED,
            ].includes(task.status)
          ) {
            throw new BadRequestException(
              'Task is no longer awaiting confirmation',
            );
          }
          if (
            (confirmed &&
              task.patient_confirmation_status ===
                CareTaskConfirmationStatus.CONFIRMED) ||
            (!confirmed &&
              task.patient_confirmation_status ===
                CareTaskConfirmationStatus.REJECTED)
          ) {
            return this.toResponse(task);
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
        },
      );
    }).then(async (response) => {
      if (response.created_by_user_id !== actor.user_id) {
        await this.notifier.notify({
          userId: response.created_by_user_id,
          event: 'care_task.confirmed',
          subject: 'وظیفهٔ مراقبتی تأیید شد',
          body: 'بیمار انجام یک وظیفهٔ مراقبتی را تأیید کرد.',
          entityId: response.id ?? taskId,
          patientId: response.patient_id,
          counterpartUserId: actor.user_id,
        });
      }
      return response;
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
