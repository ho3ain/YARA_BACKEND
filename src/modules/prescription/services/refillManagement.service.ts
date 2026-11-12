import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import { RefillRequest } from 'src/entities/medication/refill-request.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { AuditService } from '../../audit/services/audit.service';
import { PharmacyConnectionQueryService } from '../../connection/services/pharmacyConnectionQuery.service';
import { PharmacistContextService } from './pharmacistContext.service';
import { RefillStateMachineService } from './refillStateMachine.service';

/**
 * OPS-060 — refill lifecycle management, made authoritative.
 *
 * Every status change goes through RefillStateMachineService and ONE atomic
 * gated update (`WHERE id = :id AND status = :expected`) inside a
 * transaction that also writes the audit row — the loser of a race gets 409
 * REFILL_CHANGED and can never overwrite the winner. A terminal refill
 * (REJECTED/FULFILLED) is immutable: any further transition attempt is 409
 * (FULFILLED is the end of the road — the signed Phase-6 product decision).
 * `APPROVED → REJECTED` is allowed ONLY with a reason (note) — and per the
 * OpenAPI contract a reason is required for EVERY reject.
 *
 * Scoping stays exactly as repaired in OPS-012: the pharmacy comes from the
 * actor's ACTIVE membership via PharmacistContextService — never from the
 * deprecated legacy pharmacist-to-pharmacy column as a boundary (a row from
 * another pharmacy is a 403, never a silent empty read).
 *
 * Audit events: pharmacy.refill.approve | pharmacy.refill.reject |
 * pharmacy.refill.fulfill — WHO/WHAT/target/status-change/note-length only
 * (the note TEXT is never audited). The patient is notified in-app via the
 * canonical notifications domain (idempotency-keyed per logical event);
 * notification failures are best-effort and never fail the mutation.
 */

/** Stable conflict code, mirroring the TICKET_CHANGED convention. */
export const REFILL_CHANGED_CODE = 'REFILL_CHANGED';
import { renderMessage } from 'src/common/i18n/message-catalog';

// OPS-101 — status display names come from the catalog (fa default).
const FA_STATUS: Record<string, string> = {
  PENDING: renderMessage(null, 'refill.status.PENDING'),
  APPROVED: renderMessage(null, 'refill.status.APPROVED'),
  REJECTED: renderMessage(null, 'refill.status.REJECTED'),
  FULFILLED: renderMessage(null, 'refill.status.FULFILLED'),
};

type ManagedStatus = 'APPROVED' | 'REJECTED' | 'FULFILLED';

const AUDIT_ACTION_BY_TARGET: Record<ManagedStatus, string> = {
  APPROVED: 'pharmacy.refill.approve',
  REJECTED: 'pharmacy.refill.reject',
  FULFILLED: 'pharmacy.refill.fulfill',
};

/**
 * Phase-2 refill queue row: the SAFE projection of a RefillRequest for the
 * pharmacy panel (task §41/§42 — PII minimization in network payloads).
 * The raw patient UUID stays server-side; the patient appears as the opaque
 * connection ref (the same derivation as everywhere else), and the medication
 * resolves to a display name (patient's custom label first, catalog name
 * second, honest null when neither exists). `note` carries the persisted
 * reject reason so the UI can show WHY without a second call.
 */
export interface PharmacyRefillRow {
  id: string;
  patient_ref: string | null;
  patient_medication_id: string;
  medication_name: string | null;
  status: RefillRequest['status'];
  note: string | null;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class RefillManagementService {
  private readonly logger = new Logger(RefillManagementService.name);

  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    private readonly stateMachine: RefillStateMachineService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationCreatorService,

    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
    private readonly dataSource: DataSource,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,
    private readonly connectionQuery: PharmacyConnectionQueryService,
  ) {}

  async getPharmacistRefillRequests(
    pharmacistUserId: string,
    status?: string,
  ): Promise<{ pharmacy_id: string; data: PharmacyRefillRow[] }> {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    const qb = this.refillRequestRepo
      .createQueryBuilder('rr')
      .where('rr.pharmacy_id = :pharmacyId', {
        pharmacyId,
      })
      // Repair (OPS-012): the join used the COLUMN name ('rr.patient_medication')
      // but the relation property is `patientMedication` — the list 500'd for
      // every caller. Same line the membership scoping was rewritten in.
      .leftJoinAndSelect('rr.patientMedication', 'pm');

    if (status) qb.andWhere('rr.status = :status', { status });

    qb.orderBy('rr.created_at', 'DESC');

    const rows = await qb.getMany();

    // Phase-2 enrichment (batch — exactly TWO extra queries regardless of
    // queue size, no N+1): opaque patient refs via the patients bridge and
    // medication display names for the joined patient-medication rows.
    const patientRefs = await this.connectionQuery.getPatientRefs(
      rows.map((r) => r.patient_id),
    );

    const medicationIds = [
      ...new Set(
        rows
          .map((r) => r.patientMedication?.medication_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const medications = medicationIds.length
      ? await this.medicationRepo.find({
          where: { medication_id: In(medicationIds) },
          select: ['medication_id', 'name'],
        })
      : [];
    const medicationNames = new Map(
      medications.map((m) => [m.medication_id, m.name]),
    );

    const data: PharmacyRefillRow[] = rows.map((r) => ({
      id: r.id,
      patient_ref: patientRefs.get(r.patient_id) ?? null,
      patient_medication_id: r.patient_medication_id,
      medication_name:
        r.patientMedication?.custom_name ??
        (r.patientMedication?.medication_id
          ? (medicationNames.get(r.patientMedication.medication_id) ?? null)
          : null),
      status: r.status,
      note: r.note ?? null,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));

    return { pharmacy_id: pharmacyId, data };
  }

  async approveRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    return this.transition(pharmacistUserId, refillId, 'APPROVED', note);
  }

  async rejectRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    // The OpenAPI contract has ALWAYS documented reject with a REQUIRED
    // reason; the old controller/service simply ignored that. A missing
    // reason is an INPUT validation failure (400), not a state conflict.
    if (!note || !note.trim()) {
      throw new BadRequestException({
        error_code: 'REFILL_REJECT_REASON_REQUIRED',
        message: 'A rejection reason (reason) is required',
      });
    }
    return this.transition(pharmacistUserId, refillId, 'REJECTED', note);
  }

  async fulfillRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    return this.transition(pharmacistUserId, refillId, 'FULFILLED', note);
  }

  /**
   * The ONE transition path: scope → machine-validate → atomic gated
   * UPDATE (+ transactional audit) → authoritative re-read → best-effort
   * patient notification.
   */
  private async transition(
    pharmacistUserId: string,
    refillId: string,
    target: ManagedStatus,
    note?: string,
  ): Promise<{ success: true; data: RefillRequest; pharmacy_id: string }> {
    const { refill, pharmacyId } = await this.loadScopedRefill(
      pharmacistUserId,
      refillId,
    );

    const current = refill.status;

    // A stale writer (someone else already moved it, or it reached a
    // terminal state) is a CONFLICT, never a silent overwrite: REJECTED and
    // FULFILLED are terminal and FULFILLED is irreversible (409), and a
    // same-status request means the caller's view was stale (409).
    if (current === target || this.stateMachine.isTerminal(current)) {
      throw new ConflictException({
        error_code: REFILL_CHANGED_CODE,
        message: `Refill is ${current} and cannot transition to ${target} — reload and retry`,
      });
    }
    // Illegal non-terminal move (e.g. PENDING → FULFILLED) is a validation
    // failure — the machine owns the graph.
    this.stateMachine.assertTransition(current, target);

    const trimmedNote = note?.trim() ? note.trim() : (refill.note ?? null);

    const updated = await this.dataSource.transaction(async (manager) => {
      // Atomic, gated: another actor's intervening change makes affected = 0.
      const result = await manager
        .createQueryBuilder()
        .update(RefillRequest)
        .set({ status: target, note: trimmedNote })
        .where('id = :id AND status = :current', {
          id: refill.id,
          current,
        })
        .execute();

      if (!result.affected) {
        throw new ConflictException({
          error_code: REFILL_CHANGED_CODE,
          message: 'The refill was modified concurrently — reload and retry',
        });
      }

      // Transactionally-adjacent audit (the support-lifecycle convention):
      // WHO, WHAT, the target id, the status change and the note LENGTH.
      // OWNER-SIGNED Phase-6 decision: the REJECT audit additionally carries
      // the pharmacist-entered reason verbatim (bounded at 1000 chars,
      // operational text — no patient PII). Approve/fulfill notes are NOT
      // audited verbatim (length only).
      await this.audit.log({
        entityType: 'refill_request',
        entityId: refill.id,
        action: AUDIT_ACTION_BY_TARGET[target],
        userId: pharmacistUserId,
        result: 'success',
        payload: {
          pharmacy_id: pharmacyId,
          from_status: current,
          to_status: target,
          patient_medication_id: refill.patient_medication_id,
          note_length: trimmedNote ? trimmedNote.length : 0,
          ...(target === 'REJECTED' ? { reason: trimmedNote } : {}),
        },
      });

      // Authoritative re-read inside the same transaction.
      return manager.findOne(RefillRequest, {
        where: { id: refill.id },
      }) as Promise<RefillRequest>;
    });

    // Best-effort patient notification AFTER the mutation is durable —
    // a notification failure never fails the transition.
    await this.notifyPatient(updated, target, current);

    return { success: true, data: updated, pharmacy_id: pharmacyId };
  }

  /**
   * In-app notification to the refill's own patient through the canonical
   * notifications domain — idempotency-keyed per logical event, no fake
   * delivery channels (in_app only; no push/SMS claims).
   */
  private async notifyPatient(
    refill: RefillRequest,
    target: ManagedStatus,
    from: string,
  ): Promise<void> {
    try {
      // Repair (Phase 11 / OPS-110 e2e finding): `user_id` here received the
      // PATIENT PROFILE id, but notification.notifications.user_id carries an
      // FK to auth.users — the insert failed for EVERY patient, so the
      // contracted in-app side effect never landed. Resolve the LINKED auth
      // account; a userless (pharmacy-managed) profile has no in-app surface
      // and is skipped honestly — never fabricated.
      const linked = (await this.dataSource.query(
        `SELECT user_id FROM user_profiles.patients WHERE patient_id = $1`,
        [refill.patient_id],
      )) as Array<{ user_id: string | null }>;
      const notifiedUserId = linked[0]?.user_id;
      if (!notifiedUserId) {
        this.logger.warn(
          `refill patient notification skipped (no linked user; refill ${refill.id})`,
        );
        return;
      }
      await this.notifications.create({
        user_id: notifiedUserId,
        custom_subject: renderMessage(null, 'refill.status.subject'),
        custom_body: renderMessage(null, 'notification.refill.status.body', {
          from: FA_STATUS[from] ?? from,
          to: FA_STATUS[target] ?? target,
        }),
        channels: [NotificationChannel.IN_APP],
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          refill_id: refill.id,
          pharmacy_id: refill.pharmacy_id,
          from_status: from,
          to_status: target,
        },
        idempotency_key: `pharmacy.refill:${target}:${refill.id}`,
      });
    } catch (error) {
      this.logger.error(
        `refill patient notification failed (${target}, refill ${refill.id}): ${String(error)}`,
      );
    }
  }

  /**
   * The one scoped load: resolve the actor's pharmacy from membership first,
   * then require the refill row to belong to it. A row from another pharmacy
   * is a cross-tenant access attempt — 403, never a silent empty read.
   */
  private async loadScopedRefill(pharmacistUserId: string, refillId: string) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    const refill = await this.refillRequestRepo.findOne({
      where: { id: refillId },
    });

    if (!refill) throw new NotFoundException('Refill request not found');

    if (refill.pharmacy_id !== pharmacyId) {
      throw new ForbiddenException('Access denied');
    }

    return { refill, pharmacyId };
  }
}
