import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import type {
  VerifiableEntityType,
  VerificationStatus,
} from '../dtos/verification.dtos';

/**
 * The verification decision record handed back to the panel — the queue row
 * and the post-decision state, nothing more.
 */
export interface VerificationQueueRow {
  entity_type: VerifiableEntityType;
  entity_id: string;
  name: string;
  license_number: string | null;
  verification_status: string;
  verified_at: Date | null;
  verified_note: string | null;
  owning_user_id: string;
}

/**
 * OPS-014 — the professionals' verification workflow, one service for both
 * kinds (pharmacy, doctor). Rules locked here:
 *
 *   - the ONLY transition is PENDING → APPROVED | REJECTED (a decided case
 *     is final — re-deciding is a 409, not a silent rewrite);
 *   - nobody decides their OWN case (self-approval is the whole point of the
 *     queue — denied with a stable code);
 *   - rejection requires a written reason; approval may carry one;
 *   - every decision audits `org.verify.approve|reject` with actor, target
 *     and note;
 *   - the owner/doctor is notified in-app when their case is decided.
 */
@Injectable()
export class AdminVerificationService {
  constructor(
    @InjectRepository(Doctor)
    private readonly doctors: Repository<Doctor>,
    @InjectRepository(Pharmacy)
    private readonly pharmacies: Repository<Pharmacy>,
    @InjectRepository(Pharmacist)
    private readonly pharmacists: Repository<Pharmacist>,
    private readonly audit: AuditService,
    private readonly notifications: NotificationCreatorService,
  ) {}

  async listQueue(
    status: VerificationStatus,
    entityType?: VerifiableEntityType,
  ): Promise<{ total: number; items: VerificationQueueRow[] }> {
    // ADM-017 Type filter: only the requested kind is queried — the other
    // kind's repository is not touched at all (server-side narrowing).
    const [doctorRows, pharmacyRows] = await Promise.all([
      entityType === 'pharmacy'
        ? Promise.resolve([])
        : this.doctors.find({ where: { verification_status: status } }),
      entityType === 'doctor'
        ? Promise.resolve([])
        : this.pharmacies.find({ where: { verification_status: status } }),
    ]);

    const ownerUserIds = await this.resolvePharmacyOwnerUserIds(
      pharmacyRows.map((p) => p.owner_pharmacist_id),
    );
    const items: VerificationQueueRow[] = [
      ...doctorRows.map((d) => ({
        entity_type: 'doctor' as const,
        entity_id: d.doctor_id,
        name: `${d.first_name} ${d.last_name}`,
        license_number: d.license_number,
        verification_status: d.verification_status,
        verified_at: d.verified_at,
        verified_note: d.verified_note,
        owning_user_id: d.user_id,
      })),
      ...pharmacyRows.map((p) => ({
        entity_type: 'pharmacy' as const,
        entity_id: p.pharmacy_id,
        name: p.name,
        license_number: p.license_number,
        verification_status: p.verification_status,
        verified_at: p.verified_at,
        verified_note: p.verified_note,
        owning_user_id: ownerUserIds.get(p.owner_pharmacist_id) ?? '',
      })),
    ];

    return { total: items.length, items };
  }

  async decide(
    entityType: VerifiableEntityType,
    entityId: string,
    decision: 'APPROVED' | 'REJECTED',
    note: string | undefined,
    actor: AuthenticatedUser,
  ): Promise<
    VerificationQueueRow & {
      verification_status: string;
      verified_at: Date;
      verified_by: string;
      verified_note: string | null;
    }
  > {
    if (decision === 'REJECTED' && !note?.trim()) {
      throw new BadRequestException('A rejection requires a reason (note)');
    }

    const row = await this.loadCase(entityType, entityId);
    if (row.verification_status !== 'PENDING') {
      throw new ConflictException(
        `Case is already ${row.verification_status}; only PENDING cases can be decided`,
      );
    }
    if (row.owning_user_id === actor.user_id) {
      throw new ForbiddenException({
        error_code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'You cannot decide your own verification case',
      });
    }

    const now = new Date();
    const patch = {
      verification_status: decision,
      verified_at: now,
      verified_by: actor.user_id,
      verified_note: note ?? null,
    };

    if (entityType === 'doctor') {
      await this.doctors.update({ doctor_id: entityId }, patch);
    } else {
      await this.pharmacies.update({ pharmacy_id: entityId }, patch);
    }

    await this.audit.log({
      entityType: `${entityType}_verification`,
      entityId,
      action:
        decision === 'APPROVED' ? 'org.verify.approve' : 'org.verify.reject',
      userId: actor.user_id,
      payload: {
        entity_type: entityType,
        decision,
        note: note ?? null,
        decided_by: actor.user_id,
        decided_at: now,
      },
    });

    await this.notifications.create({
      user_id: row.owning_user_id,
      custom_subject:
        decision === 'APPROVED'
          ? renderMessage(null, 'verification.approved.subject')
          : renderMessage(null, 'verification.rejected.subject'),
      custom_body:
        decision === 'APPROVED'
          ? renderMessage(null, 'verification.approved.body', {
              name: row.name,
            })
          : renderMessage(null, 'verification.rejected.body', {
              name: row.name,
              note: note ?? '',
            }),
      channels: [NotificationChannel.IN_APP],
    });

    return { ...row, ...patch };
  }

  private async loadCase(
    entityType: VerifiableEntityType,
    entityId: string,
  ): Promise<VerificationQueueRow> {
    if (entityType === 'doctor') {
      const doctor = await this.doctors.findOne({
        where: { doctor_id: entityId },
      });
      if (!doctor)
        throw new NotFoundException('Doctor verification case not found');
      return {
        entity_type: 'doctor',
        entity_id: doctor.doctor_id,
        name: `${doctor.first_name} ${doctor.last_name}`,
        license_number: doctor.license_number,
        verification_status: doctor.verification_status,
        verified_at: doctor.verified_at,
        verified_note: doctor.verified_note,
        owning_user_id: doctor.user_id,
      };
    }

    const pharmacy = await this.pharmacies.findOne({
      where: { pharmacy_id: entityId },
    });
    if (!pharmacy)
      throw new NotFoundException('Pharmacy verification case not found');
    const ownerUserIds = await this.resolvePharmacyOwnerUserIds([
      pharmacy.owner_pharmacist_id,
    ]);
    return {
      entity_type: 'pharmacy',
      entity_id: pharmacy.pharmacy_id,
      name: pharmacy.name,
      license_number: pharmacy.license_number,
      verification_status: pharmacy.verification_status,
      verified_at: pharmacy.verified_at,
      verified_note: pharmacy.verified_note,
      owning_user_id: ownerUserIds.get(pharmacy.owner_pharmacist_id) ?? '',
    };
  }

  /**
   * owner_pharmacist_id is a pharmacist_id; membership and self-approval
   * speak user identity — resolve the chain in one batched query.
   */
  private async resolvePharmacyOwnerUserIds(
    pharmacistIds: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const ids = [...new Set(pharmacistIds.filter(Boolean))];
    if (!ids.length) return map;
    const rows = await this.pharmacists
      .createQueryBuilder('ph')
      .select(['ph.pharmacist_id AS pharmacist_id', 'ph.user_id AS user_id'])
      .where('ph.pharmacist_id IN (:...ids)', { ids })
      .getRawMany<{ pharmacist_id: string; user_id: string }>();
    for (const row of rows) map.set(row.pharmacist_id, row.user_id);
    return map;
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
