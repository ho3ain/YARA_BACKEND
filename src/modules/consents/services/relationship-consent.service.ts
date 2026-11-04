import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { AuditService } from '../../audit/services/audit.service';
import { CURRENT_POLICY_VERSION } from '../consent.policy';
import { GrantRelationshipConsentDto } from '../dto/relationship-consent.dto';
import { RelationshipConsent } from '../entities/relationship-consent.entity';
import { normalizeCaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';

@Injectable()
export class RelationshipConsentService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  private async ownedConnection(
    manager: EntityManager,
    id: string,
    ownerUserId: string,
    lock: boolean,
  ) {
    const connection = await manager.getRepository(Connection).findOne({
      where: { id },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!connection) throw new NotFoundException('Relationship not found');
    const patient = await manager.getRepository(Patient).findOne({
      where: { patient_id: connection.target_person_id, user_id: ownerUserId },
    });
    const caregiver = await manager.getRepository(Caregiver).findOne({
      where: {
        caregiver_id: connection.acceptor_person_id,
        user_id: connection.acceptor_account_id,
      },
    });
    if (
      !patient ||
      !caregiver ||
      connection.connection_type !== ConnectionType.CAREGIVER ||
      connection.requester_person_id !== patient.patient_id
    ) {
      throw new ForbiddenException(
        'Only the subject may manage this relationship consent',
      );
    }
    return { connection, patient, caregiver };
  }

  async get(id: string, ownerUserId: string) {
    const { connection } = await this.ownedConnection(
      this.dataSource.manager,
      id,
      ownerUserId,
      false,
    );
    const current = await this.dataSource
      .getRepository(RelationshipConsent)
      .findOne({
        where: { relationship_id: id, status: 'granted' },
      });
    return {
      policy_version: CURRENT_POLICY_VERSION,
      relationship_id: id,
      permissions: connection.permissions,
      consent: current,
    };
  }

  async grant(
    id: string,
    ownerUserId: string,
    dto: GrantRelationshipConsentDto,
  ) {
    if (dto.policy_version !== CURRENT_POLICY_VERSION) {
      throw new ConflictException({
        error_code: 'CONSENT_POLICY_CHANGED',
        message: 'Review the current policy version',
      });
    }
    return this.dataSource.transaction(async (manager) => {
      const { connection } = await this.ownedConnection(
        manager,
        id,
        ownerUserId,
        true,
      );
      if (!connection.isActive())
        throw new ForbiddenException('Relationship is not active');
      const expected = connection.permissions.map(normalizeCaregiverPermission);
      if (expected.some((item) => item === null)) {
        throw new ConflictException(
          'Unknown existing permissions require owner review',
        );
      }
      const requested = [...new Set(dto.permissions)].sort();
      const currentPermissions = [...new Set(expected as string[])].sort();
      if (JSON.stringify(requested) !== JSON.stringify(currentPermissions)) {
        throw new ConflictException({
          error_code: 'CONSENT_SCOPE_CHANGED',
          message: 'Review the current relationship permissions',
        });
      }
      const repo = manager.getRepository(RelationshipConsent);
      const prior = await repo.findOne({
        where: { relationship_id: id, status: 'granted' },
      });
      if (
        prior &&
        prior.policy_version === dto.policy_version &&
        JSON.stringify([...prior.permission_snapshot].sort()) ===
          JSON.stringify(requested)
      ) {
        return prior;
      }
      const now = new Date();
      if (prior) {
        prior.status = 'superseded';
        prior.revoked_at = now;
        prior.revoked_by = ownerUserId;
        await repo.save(prior);
      }
      const latest = await repo.findOne({
        where: { relationship_id: id },
        order: { revision: 'DESC' },
      });
      const consent = await repo.save(
        repo.create({
          relationship_id: id,
          subject_user_id: ownerUserId,
          actor_user_id: connection.acceptor_account_id,
          revision: (latest?.revision ?? 0) + 1,
          policy_version: dto.policy_version,
          permission_snapshot: requested,
          status: 'granted',
          granted_at: now,
          revoked_at: null,
          granted_by: ownerUserId,
          revoked_by: null,
        }),
      );
      await this.audit.log({
        entityType: 'relationship_consent',
        entityId: consent.id,
        action: 'relationship_consent.granted',
        userId: ownerUserId,
        entityManager: manager,
        payload: {
          relationship_id: id,
          actor_user_id: consent.actor_user_id,
          policy_version: consent.policy_version,
          revision: consent.revision,
          permissions: consent.permission_snapshot,
        },
      });
      return consent;
    });
  }

  async withdraw(id: string, ownerUserId: string) {
    return this.dataSource.transaction(async (manager) => {
      await this.ownedConnection(manager, id, ownerUserId, true);
      const repo = manager.getRepository(RelationshipConsent);
      const current = await repo.findOne({
        where: { relationship_id: id, status: 'granted' },
      });
      if (!current) return { withdrawn: true, already_withdrawn: true };
      current.status = 'withdrawn';
      current.revoked_at = new Date();
      current.revoked_by = ownerUserId;
      await repo.save(current);
      await this.audit.log({
        entityType: 'relationship_consent',
        entityId: current.id,
        action: 'relationship_consent.withdrawn',
        userId: ownerUserId,
        entityManager: manager,
        payload: {
          relationship_id: id,
          actor_user_id: current.actor_user_id,
          revision: current.revision,
        },
      });
      return { withdrawn: true, already_withdrawn: false };
    });
  }
}
