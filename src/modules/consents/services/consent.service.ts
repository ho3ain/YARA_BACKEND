import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { ConsentGrant } from '../entities/consent-grant.entity';
import { ConsentPurpose } from '../consent-purpose.enum';
import { ConsentSource } from '../consent-source.enum';
import { ConsentStateDto } from '../dto/consent-state.dto';
import { UpdateConsentsDto } from '../dto/update-consents.dto';
import {
  CONSENT_POLICY,
  CURRENT_POLICY_VERSION,
  POLICY_BY_PURPOSE,
} from '../consent.policy';

/**
 * Consent state for the account, with the behaviour it controls.
 *
 * Reads are cheap and total: every purpose in `CONSENT_POLICY` is returned
 * whether or not a row exists, so the client never has to know that ESSENTIAL is
 * deliberately not persisted (a fact that cannot change has no business in a
 * table the user edits).
 *
 * `isGranted` is the one function other modules must use, so a feature cannot
 * quietly decide its own consent semantics:
 *   - ESSENTIAL is always true (it is not a choice);
 *   - any other purpose is false unless a row says otherwise — the default for
 *     "never asked" is OFF, not ON.
 */
@Injectable()
export class ConsentService {
  private readonly logger = new Logger(ConsentService.name);

  constructor(
    @InjectRepository(ConsentGrant)
    private readonly grants: Repository<ConsentGrant>,
    @InjectRepository(MedicalAuditLog)
    private readonly audit: Repository<MedicalAuditLog>,
  ) {}

  async list(userId: string): Promise<ConsentStateDto[]> {
    const rows = await this.grants.find({
      where: { user_id: userId, purpose: In(Object.values(ConsentPurpose)) },
    });
    const byPurpose = new Map(rows.map((row) => [row.purpose, row]));

    return CONSENT_POLICY.map((policy) => {
      const row = byPurpose.get(policy.purpose);
      const granted = policy.user_controlled ? !!row?.granted : true;
      const version = row?.policy_version ?? CURRENT_POLICY_VERSION;

      return {
        purpose: policy.purpose,
        granted,
        user_controlled: policy.user_controlled,
        policy_version: version,
        changed_at: row
          ? (row.updated_at ?? row.created_at).toISOString()
          : null,
        source: row?.source ?? null,
        // A grant recorded against an older text must be re-confirmed.
        needs_reask:
          !!row &&
          policy.user_controlled &&
          row.policy_version !== CURRENT_POLICY_VERSION,
      };
    });
  }

  async update(
    userId: string,
    dto: UpdateConsentsDto,
  ): Promise<ConsentStateDto[]> {
    for (const change of dto.changes) {
      const policy = POLICY_BY_PURPOSE.get(change.purpose);
      if (!policy) {
        throw new BadRequestException({
          code: 'UNKNOWN_PURPOSE',
          purpose: change.purpose,
        });
      }
      if (!policy.user_controlled) {
        // Refusing is the only correct answer: accepting `granted:false` for a
        // purpose the product needs would either lie to the user or break the
        // app, and silently ignoring it would make the UI a decoration.
        throw new BadRequestException({
          code: 'PURPOSE_NOT_USER_CONTROLLED',
          purpose: change.purpose,
        });
      }
    }

    const source = dto.source ?? ConsentSource.SETTINGS;

    for (const change of dto.changes) {
      let row = await this.grants.findOne({
        where: { user_id: userId, purpose: change.purpose },
      });

      const now = new Date();
      if (!row) {
        row = this.grants.create({
          user_id: userId,
          purpose: change.purpose,
          granted: change.granted,
          policy_version: change.policy_version,
          source,
          granted_at: change.granted ? now : null,
          withdrawn_at: change.granted ? null : now,
        });
      } else {
        if (row.granted !== change.granted) {
          row.granted_at = change.granted ? now : row.granted_at;
          row.withdrawn_at = change.granted ? row.withdrawn_at : now;
        }
        row.granted = change.granted;
        row.policy_version = change.policy_version;
        row.source = source;
      }

      await this.grants.save(row);
      await this.recordAudit(userId, change.purpose, change.granted, source);
    }

    return this.list(userId);
  }

  /** The gate other services call. Unknown purpose ⇒ not granted. */
  async isGranted(userId: string, purpose: ConsentPurpose): Promise<boolean> {
    if (purpose === ConsentPurpose.ESSENTIAL) return true;
    const row = await this.grants.findOne({
      where: { user_id: userId, purpose },
    });
    return !!row?.granted;
  }

  private async recordAudit(
    userId: string,
    purpose: ConsentPurpose,
    granted: boolean,
    source: ConsentSource,
  ): Promise<void> {
    try {
      await this.audit.save(
        this.audit.create({
          entity_type: 'consent_grant',
          // The audit table wants an entity id; the composite key is the
          // identity of a grant, and keeping it as text avoids inventing a row.
          entity_id: userId,
          action: granted ? 'consent.granted' : 'consent.withdrawn',
          performed_by: userId,
          payload: { purpose, source, policy_version: CURRENT_POLICY_VERSION },
        }),
      );
    } catch (error) {
      // An audit write must never roll back the user's own decision, but it
      // must not disappear quietly either.
      this.logger.error(
        `consent audit write failed: ${(error as Error).message}`,
      );
    }
  }
}
