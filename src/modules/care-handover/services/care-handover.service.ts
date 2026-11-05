import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { CareCircleLifecycleNotifier } from '../../notification/services/care-circle-lifecycle-notifier.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CreateCareHandoverDto } from '../dto/create-care-handover.dto';
import {
  CareHandover,
  CareHandoverStatus,
} from '../entities/care-handover.entity';

/**
 * Care Handover service.
 *
 * Authorization model (deny-by-default, re-checked on every call):
 *  - create: the patient themself, or a companion of that patient holding
 *    MANAGE_CARE_TASKS (the care-coordination grant). The receiver must be
 *    an active companion of the SAME patient — handing over to a stranger
 *    is impossible by construction.
 *  - list/read: the patient, the giver, the receiver (via the same access
 *    resolution every other care surface uses).
 *  - acknowledge/decline: only the receiver, only from `pending`.
 * Handing over never edits history: the record is append-only except for
 * the receiver's response, and every transition is audited in-transaction.
 */
@Injectable()
export class CareHandoverService {
  constructor(
    @InjectRepository(CareHandover)
    private readonly repo: Repository<CareHandover>,
    private readonly dataSource: DataSource,
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
    private readonly notifier: CareCircleLifecycleNotifier,
  ) {}

  async create(
    actor: AuthenticatedUser,
    dto: CreateCareHandoverDto,
  ): Promise<CareHandover> {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.MANAGE_CARE_TASKS,
    );

    if (dto.to_user_id === actor.user_id) {
      throw new BadRequestException('Cannot hand over to yourself');
    }

    // The receiver must currently belong to this patient's care circle.
    await this.patientAccess.resolvePatientForActor(
      {
        sub: dto.to_user_id,
        user_id: dto.to_user_id,
        role: UserRole.CAREGIVER,
      },
      patientId,
    );

    const saved = await this.dataSource.transaction(async (manager) => {
      const handover = manager.create(CareHandover, {
        patient_id: patientId,
        from_user_id: actor.user_id,
        to_user_id: dto.to_user_id,
        summary: dto.summary,
        open_items: dto.open_items ?? null,
        status: CareHandoverStatus.PENDING,
      });
      const row = await manager.save(handover);
      await this.audit.log({
        entityType: 'care_handover',
        entityId: row.id,
        action: 'care_handover.created',
        userId: actor.user_id,
        entityManager: manager,
        payload: { patient_id: patientId, to_user_id: dto.to_user_id },
      });
      return row;
    });

    await this.notifier.notify({
      userId: dto.to_user_id,
      event: 'care_handover.created',
      subject: 'انتقال مسئولیت مراقبت',
      body: 'یک همراه، مسئولیت مراقبت را با خلاصهٔ وضعیت به شما منتقل کرده است. تا تأیید شما، مسئولیت منتقل نشده است.',
      entityId: saved.id,
    });
    return saved;
  }

  /**
   * The patient's active care team (receiver picker for handovers).
   * Visible to the patient and to companions holding MANAGE_CARE_TASKS —
   * the same people allowed to coordinate this patient's care. Names are
   * shown because the patient assembled this team and handovers are
   * addressed to a person, not an opaque id.
   */
  async team(
    actor: AuthenticatedUser,
    patientId: string,
  ): Promise<Array<{ user_id: string; display_name: string | null }>> {
    const resolved = await this.patientAccess.resolvePatientIdForActor(
      actor,
      patientId,
      CaregiverPermission.MANAGE_CARE_TASKS,
    );
    return this.dataSource.query<
      Array<{ user_id: string; display_name: string | null }>
    >(
      `SELECT c.acceptor_account_id AS user_id,
              NULLIF(TRIM(COALESCE(cg.first_name,'') || ' ' || COALESCE(cg.last_name,'')), '') AS display_name
       FROM public.connections c
       LEFT JOIN user_profiles.caregivers cg ON cg.caregiver_id = c.acceptor_person_id
       WHERE c.target_person_id = $1
         AND c.connection_type = 'caregiver'
         AND c.status = 'active'`,
      [resolved],
    );
  }

  /**
   * Read access follows the model in the class header: the patient and
   * care coordinators (MANAGE_CARE_TASKS) see the patient's handovers;
   * any other active companion sees only handovers they gave or received —
   * otherwise a receiver without the coordination grant could respond to
   * a handover (receiver-only) yet never read it.
   */
  private async resolveReadAccess(
    actor: AuthenticatedUser,
    patientId: string,
  ): Promise<{ resolved: string; partyOnly: boolean }> {
    try {
      const resolved = await this.patientAccess.resolvePatientIdForActor(
        actor,
        patientId,
        CaregiverPermission.MANAGE_CARE_TASKS,
      );
      return { resolved, partyOnly: false };
    } catch {
      // Fall back to party-only visibility when the actor is an active
      // companion of this patient without the coordination grant. Throws
      // (403) for anyone with no relationship at all.
      const resolved = await this.patientAccess.resolvePatientIdForActor(
        actor,
        patientId,
      );
      return { resolved, partyOnly: true };
    }
  }

  async list(
    actor: AuthenticatedUser,
    patientId: string,
  ): Promise<CareHandover[]> {
    const { resolved, partyOnly } = await this.resolveReadAccess(
      actor,
      patientId,
    );
    if (!partyOnly) {
      return this.repo.find({
        where: { patient_id: resolved },
        order: { created_at: 'DESC' },
        take: 100,
      });
    }
    return this.repo.find({
      where: [
        { patient_id: resolved, from_user_id: actor.user_id },
        { patient_id: resolved, to_user_id: actor.user_id },
      ],
      order: { created_at: 'DESC' },
      take: 100,
    });
  }

  async getById(actor: AuthenticatedUser, id: string): Promise<CareHandover> {
    const handover = await this.repo.findOne({ where: { id } });
    if (!handover) throw new NotFoundException('Handover not found');
    const { partyOnly } = await this.resolveReadAccess(
      actor,
      handover.patient_id,
    );
    if (
      partyOnly &&
      handover.from_user_id !== actor.user_id &&
      handover.to_user_id !== actor.user_id
    ) {
      throw new ForbiddenException('Handover not visible to this actor');
    }
    return handover;
  }

  async respond(
    actor: AuthenticatedUser,
    id: string,
    accept: boolean,
  ): Promise<CareHandover> {
    const saved = await this.dataSource.transaction(async (manager) => {
      const handover = await manager.findOne(CareHandover, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!handover) throw new NotFoundException('Handover not found');
      if (handover.to_user_id !== actor.user_id) {
        throw new ForbiddenException(
          'Only the receiving companion can respond to a handover',
        );
      }
      if (handover.status !== CareHandoverStatus.PENDING) {
        throw new BadRequestException(
          'This handover has already been answered',
        );
      }
      handover.status = accept
        ? CareHandoverStatus.ACKNOWLEDGED
        : CareHandoverStatus.DECLINED;
      handover.responded_at = new Date();
      const row = await manager.save(handover);
      await this.audit.log({
        entityType: 'care_handover',
        entityId: row.id,
        action: accept
          ? 'care_handover.acknowledged'
          : 'care_handover.declined',
        userId: actor.user_id,
        entityManager: manager,
        payload: { patient_id: row.patient_id },
      });
      return row;
    });

    const event = accept
      ? 'care_handover.acknowledged'
      : 'care_handover.declined';
    await this.notifier.notify({
      userId: saved.from_user_id,
      event,
      subject: accept ? 'انتقال مسئولیت پذیرفته شد' : 'انتقال مسئولیت رد شد',
      body: accept
        ? 'همراه گیرنده، انتقال مسئولیت مراقبت را تأیید کرد.'
        : 'همراه گیرنده، انتقال مسئولیت مراقبت را نپذیرفت؛ مسئولیت همچنان با شماست.',
      entityId: saved.id,
    });
    return saved;
  }
}
