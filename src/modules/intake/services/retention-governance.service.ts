import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AuditService } from '../../audit/services/audit.service';
import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { RlsContextService } from '../../security/services/rls-context.service';
import {
  runGuardedCron,
  SchedulerFailureReporter,
} from '../../../common/scheduler/scheduler-failure';
import {
  IMMUTABLE_RETENTION_CATEGORIES,
  type RetentionDataCategory,
} from '../intake.constants';
import {
  IntakeAnswer,
  IntakeSession,
  MatchingFeatureProfile,
  RetentionLegalHold,
  RetentionPolicy,
} from '../entities/intake.entities';
import {
  DataAccessRequest,
  DataSharingGrant,
} from '../../data-sharing/entities/data-sharing.entities';
import { CaseAttachment } from '../../service-case/entities/service-case.entity';
import type {
  ExecuteRetentionSweepDto,
  PlaceLegalHoldDto,
  ReleaseLegalHoldDto,
  UpsertRetentionPolicyDto,
} from '../dto/intake.dto';

export interface RetentionCategoryOutcome {
  policy_key: string;
  data_category: RetentionDataCategory;
  deletion_mode: string;
  dry_run: boolean;
  eligible_for_archival: number;
  eligible_for_redaction_or_deletion: number;
  archived_count: number;
  redacted_or_deleted_count: number;
  blocked_by_legal_hold_count: number;
  global_hold_active: boolean;
  note?: string;
}

export interface RetentionSweepSummary {
  executed_at: string;
  dry_run: boolean;
  trigger: 'manual' | 'scheduled';
  evaluated_policies_count: number;
  skipped_unapproved_or_inactive_count: number;
  outcomes: RetentionCategoryOutcome[];
}

const SYSTEM_AUDIT_FALLBACK_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * Canonical Retention Governance Engine (Phase 2.1 — Section 2).
 *
 * Reuses existing canonical TypeORM repositories, RlsContextService, and
 * AuditService (audit.medical_audit_log) with zero parallel storage or audit
 * systems. Never deletes without an active, approved policy (SoD:
 * approved_by <> created_by) and respects per-entity and global Legal Holds.
 */
@Injectable()
export class RetentionGovernanceService {
  private readonly logger = new Logger(RetentionGovernanceService.name);
  private readonly schedulerReporter = new SchedulerFailureReporter(
    this.logger,
  );

  constructor(
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
  ) {}

  /* ═══════════════════════════════════════════════════════════════════
   * 1. Policy Governance (Create/Update Draft -> Independent Approval)
   * ═══════════════════════════════════════════════════════════════════ */

  listPolicies(actor: AuthenticatedUser) {
    return this.rls.withAdmin(actor, (manager) =>
      manager.getRepository(RetentionPolicy).find({
        order: { data_category: 'ASC', policy_key: 'ASC' },
      }),
    );
  }

  upsertPolicy(actor: AuthenticatedUser, dto: UpsertRetentionPolicyDto) {
    if (
      IMMUTABLE_RETENTION_CATEGORIES.includes(dto.data_category) &&
      dto.deletion_mode !== 'ARCHIVE_ONLY'
    ) {
      throw new BadRequestException(
        `IMMUTABLE_CATEGORY_REQUIRES_ARCHIVE_ONLY:${dto.data_category}`,
      );
    }
    if (
      dto.archive_after_days !== undefined &&
      dto.archive_after_days !== null &&
      dto.archive_after_days > dto.retention_days
    ) {
      throw new BadRequestException(
        'ARCHIVE_AFTER_DAYS_MUST_NOT_EXCEED_RETENTION_DAYS',
      );
    }

    return this.rls.withAdmin(actor, async (manager) => {
      const repo = manager.getRepository(RetentionPolicy);
      const existing = await repo.findOne({
        where: { policy_key: dto.policy_key.trim() },
        lock: { mode: 'pessimistic_write' },
      });

      const saved = existing
        ? await repo.save(
            Object.assign(existing, {
              data_category: dto.data_category,
              title_fa: dto.title_fa.trim(),
              title_en: dto.title_en.trim(),
              retention_days: dto.retention_days,
              archive_after_days: dto.archive_after_days ?? null,
              deletion_mode: dto.deletion_mode,
              auto_execute_enabled: dto.auto_execute_enabled ?? false,
              requires_legal_signoff: dto.requires_legal_signoff ?? true,
              legal_basis_reference: dto.legal_basis_reference?.trim() ?? null,
              // Any edit resets approval and deactivates until independent sign-off (SoD)
              active: false,
              approved_by: null,
              approved_at: null,
              created_by: actor.user_id,
              version: existing.version + 1,
            }),
          )
        : await repo.save(
            repo.create({
              policy_key: dto.policy_key.trim(),
              data_category: dto.data_category,
              title_fa: dto.title_fa.trim(),
              title_en: dto.title_en.trim(),
              retention_days: dto.retention_days,
              archive_after_days: dto.archive_after_days ?? null,
              deletion_mode: dto.deletion_mode,
              auto_execute_enabled: dto.auto_execute_enabled ?? false,
              requires_legal_signoff: dto.requires_legal_signoff ?? true,
              legal_basis_reference: dto.legal_basis_reference?.trim() ?? null,
              active: false,
              version: 1,
              created_by: actor.user_id,
              approved_by: null,
              approved_at: null,
            }),
          );

      await this.audit.log({
        entityType: 'retention_governance',
        entityId: saved.policy_id,
        action: 'retention.policy.upserted',
        userId: actor.user_id,
        payload: {
          policy_key: saved.policy_key,
          data_category: saved.data_category,
          deletion_mode: saved.deletion_mode,
          retention_days: saved.retention_days,
          version: saved.version,
        },
        entityManager: manager,
      });
      return saved;
    });
  }

  approveAndActivatePolicy(
    actor: AuthenticatedUser,
    policyId: string,
    activate = true,
  ) {
    return this.rls.withAdmin(actor, async (manager) => {
      const repo = manager.getRepository(RetentionPolicy);
      const policy = await repo.findOne({
        where: { policy_id: policyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!policy) throw new NotFoundException('RETENTION_POLICY_NOT_FOUND');
      if (!policy.created_by) {
        throw new ConflictException(
          'RETENTION_TEMPLATE_REQUIRES_ADMIN_SUBMISSION_BEFORE_APPROVAL',
        );
      }
      if (policy.created_by === actor.user_id) {
        throw new ForbiddenException('SELF_APPROVAL_FORBIDDEN');
      }
      policy.approved_by = actor.user_id;
      policy.approved_at = new Date();
      policy.active = activate;
      const saved = await repo.save(policy);

      await this.audit.log({
        entityType: 'retention_governance',
        entityId: saved.policy_id,
        action: 'retention.policy.approved',
        userId: actor.user_id,
        payload: {
          policy_key: saved.policy_key,
          data_category: saved.data_category,
          active: saved.active,
          version: saved.version,
        },
        entityManager: manager,
      });
      return saved;
    });
  }

  setPolicyActive(actor: AuthenticatedUser, policyId: string, active: boolean) {
    return this.rls.withAdmin(actor, async (manager) => {
      const repo = manager.getRepository(RetentionPolicy);
      const policy = await repo.findOne({
        where: { policy_id: policyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!policy) throw new NotFoundException('RETENTION_POLICY_NOT_FOUND');
      if (active && (!policy.approved_by || !policy.approved_at)) {
        throw new ConflictException(
          'RETENTION_POLICY_APPROVAL_REQUIRED_BEFORE_ACTIVATION',
        );
      }
      policy.active = active;
      const saved = await repo.save(policy);
      await this.audit.log({
        entityType: 'retention_governance',
        entityId: saved.policy_id,
        action: active
          ? 'retention.policy.activated'
          : 'retention.policy.deactivated',
        userId: actor.user_id,
        payload: { policy_key: saved.policy_key, active: saved.active },
        entityManager: manager,
      });
      return saved;
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 2. Legal Holds
   * ═══════════════════════════════════════════════════════════════════ */

  listLegalHolds(actor: AuthenticatedUser, status?: 'ACTIVE' | 'RELEASED') {
    return this.rls.withAdmin(actor, (manager) =>
      manager.getRepository(RetentionLegalHold).find({
        where: status ? { status } : {},
        order: { placed_at: 'DESC' },
      }),
    );
  }

  placeLegalHold(actor: AuthenticatedUser, dto: PlaceLegalHoldDto) {
    if (dto.target_entity_type !== 'GLOBAL_CATEGORY' && !dto.target_entity_id) {
      throw new BadRequestException('TARGET_ENTITY_ID_REQUIRED_FOR_HOLD');
    }
    return this.rls.withAdmin(actor, async (manager) => {
      const repo = manager.getRepository(RetentionLegalHold);
      const saved = await repo.save(
        repo.create({
          data_category: dto.data_category,
          target_entity_type: dto.target_entity_type,
          target_entity_id:
            dto.target_entity_type === 'GLOBAL_CATEGORY'
              ? null
              : (dto.target_entity_id ?? null),
          reason: dto.reason.trim(),
          legal_reference: dto.legal_reference?.trim() ?? null,
          status: 'ACTIVE',
          placed_by: actor.user_id,
        }),
      );
      await this.audit.log({
        entityType: 'retention_governance',
        entityId: saved.hold_id,
        action: 'retention.legal_hold.placed',
        userId: actor.user_id,
        payload: {
          data_category: saved.data_category,
          target_entity_type: saved.target_entity_type,
          target_entity_id: saved.target_entity_id,
        },
        entityManager: manager,
      });
      return saved;
    });
  }

  releaseLegalHold(
    actor: AuthenticatedUser,
    holdId: string,
    dto: ReleaseLegalHoldDto,
  ) {
    return this.rls.withAdmin(actor, async (manager) => {
      const repo = manager.getRepository(RetentionLegalHold);
      const hold = await repo.findOne({
        where: { hold_id: holdId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!hold) throw new NotFoundException('LEGAL_HOLD_NOT_FOUND');
      if (hold.status === 'RELEASED') {
        throw new ConflictException('LEGAL_HOLD_ALREADY_RELEASED');
      }
      hold.status = 'RELEASED';
      hold.released_by = actor.user_id;
      hold.released_at = new Date();
      hold.release_reason = dto.release_reason.trim();
      const saved = await repo.save(hold);
      await this.audit.log({
        entityType: 'retention_governance',
        entityId: saved.hold_id,
        action: 'retention.legal_hold.released',
        userId: actor.user_id,
        payload: {
          data_category: saved.data_category,
          target_entity_type: saved.target_entity_type,
        },
        entityManager: manager,
      });
      return saved;
    });
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 3. Canonical Retention Sweep (Dry-Run + Controlled Execution + Cron)
   * ═══════════════════════════════════════════════════════════════════ */

  executeManualSweep(
    actor: AuthenticatedUser,
    dto: ExecuteRetentionSweepDto,
  ): Promise<RetentionSweepSummary> {
    const dryRun = dto.dry_run !== false;
    return this.rls.withAdmin(actor, (manager) =>
      this.runSweepWithin(manager, {
        actor,
        dryRun,
        trigger: 'manual',
        dataCategory: dto.data_category,
        overrideAgeDays:
          dryRun && dto.override_age_days_for_dry_run_only !== undefined
            ? dto.override_age_days_for_dry_run_only
            : undefined,
      }),
    );
  }

  @Cron('0 3 * * *', {
    name: 'intake-retention-governance',
    timeZone: 'Asia/Tehran',
  })
  async scheduledSweep(): Promise<void> {
    await runGuardedCron(
      this.schedulerReporter,
      'intake-retention-governance',
      undefined,
      async () => {
        await this.rls.withService('consultation-lifecycle-ops', (manager) =>
          this.runSweepWithin(manager, {
            dryRun: false,
            trigger: 'scheduled',
          }),
        );
      },
    );
  }

  listRetentionAuditEvents(actor: AuthenticatedUser) {
    return this.rls.withAdmin(actor, (manager) =>
      manager
        .getRepository(MedicalAuditLog)
        .createQueryBuilder('log')
        .where(`log.entity_type = 'retention_governance'`)
        .orWhere(`log.action LIKE 'retention.%'`)
        .orderBy('log.created_at', 'DESC')
        .take(100)
        .getMany(),
    );
  }

  private async runSweepWithin(
    manager: EntityManager,
    opts: {
      actor?: AuthenticatedUser;
      dryRun: boolean;
      trigger: 'manual' | 'scheduled';
      dataCategory?: RetentionDataCategory;
      overrideAgeDays?: number;
    },
  ): Promise<RetentionSweepSummary> {
    const now = new Date();
    const policies = await manager.getRepository(RetentionPolicy).find({
      where: opts.dataCategory ? { data_category: opts.dataCategory } : {},
      order: { data_category: 'ASC', policy_key: 'ASC' },
    });

    const validPolicies = policies.filter((p) => {
      if (!p.active || !p.approved_by || !p.approved_at) return false;
      if (p.created_by && p.created_by === p.approved_by) return false;
      if (opts.trigger === 'scheduled' && !p.auto_execute_enabled) return false;
      return true;
    });
    const skippedCount = policies.length - validPolicies.length;

    const activeHolds = await manager.getRepository(RetentionLegalHold).find({
      where: { status: 'ACTIVE' },
    });

    const outcomes: RetentionCategoryOutcome[] = [];

    for (const policy of validPolicies) {
      const outcome = await this.evaluatePolicyWithin(
        manager,
        policy,
        activeHolds,
        now,
        opts.dryRun,
        opts.overrideAgeDays,
      );
      outcomes.push(outcome);
    }

    const auditActorId =
      opts.actor?.user_id ??
      validPolicies[0]?.approved_by ??
      policies[0]?.created_by ??
      SYSTEM_AUDIT_FALLBACK_UUID;

    if (validPolicies.length > 0 || opts.trigger === 'manual') {
      await this.audit.log({
        entityType: 'retention_governance',
        entityId: validPolicies[0]?.policy_id ?? SYSTEM_AUDIT_FALLBACK_UUID,
        action: opts.dryRun
          ? 'retention.sweep.dry_run'
          : 'retention.sweep.executed',
        userId: auditActorId,
        payload: {
          trigger: opts.trigger,
          dry_run: opts.dryRun,
          evaluated_policies: validPolicies.length,
          skipped_unapproved_or_inactive: skippedCount,
          outcomes: outcomes.map((o) => ({
            policy_key: o.policy_key,
            category: o.data_category,
            archived: o.archived_count,
            redacted_deleted: o.redacted_or_deleted_count,
            held: o.blocked_by_legal_hold_count,
          })),
        },
        entityManager: manager,
      });
    }

    return {
      executed_at: now.toISOString(),
      dry_run: opts.dryRun,
      trigger: opts.trigger,
      evaluated_policies_count: validPolicies.length,
      skipped_unapproved_or_inactive_count: skippedCount,
      outcomes,
    };
  }

  private hasHold(
    holds: RetentionLegalHold[],
    category: RetentionDataCategory,
    targets: Array<{ type: string; id: string | null | undefined }>,
  ): boolean {
    return holds.some((h) => {
      if (h.data_category !== category) return false;
      if (h.target_entity_type === 'GLOBAL_CATEGORY') return true;
      return targets.some(
        (t) =>
          t.id &&
          h.target_entity_type === t.type &&
          h.target_entity_id === t.id,
      );
    });
  }

  private async evaluatePolicyWithin(
    manager: EntityManager,
    policy: RetentionPolicy,
    holds: RetentionLegalHold[],
    now: Date,
    dryRun: boolean,
    overrideAgeDays?: number,
  ): Promise<RetentionCategoryOutcome> {
    const globalHold = holds.some(
      (h) =>
        h.data_category === policy.data_category &&
        h.target_entity_type === 'GLOBAL_CATEGORY',
    );
    const outcome: RetentionCategoryOutcome = {
      policy_key: policy.policy_key,
      data_category: policy.data_category,
      deletion_mode: policy.deletion_mode,
      dry_run: dryRun,
      eligible_for_archival: 0,
      eligible_for_redaction_or_deletion: 0,
      archived_count: 0,
      redacted_or_deleted_count: 0,
      blocked_by_legal_hold_count: 0,
      global_hold_active: globalHold,
    };

    const effectiveRetentionDays =
      overrideAgeDays !== undefined ? overrideAgeDays : policy.retention_days;
    const effectiveArchiveDays =
      overrideAgeDays !== undefined
        ? overrideAgeDays
        : (policy.archive_after_days ?? policy.retention_days);

    const retentionCutoff = new Date(
      now.getTime() - effectiveRetentionDays * 86_400_000,
    );
    const archiveCutoff = new Date(
      now.getTime() - effectiveArchiveDays * 86_400_000,
    );

    if (globalHold) {
      outcome.note = 'BLOCKED_BY_GLOBAL_LEGAL_HOLD';
      return outcome;
    }

    switch (policy.data_category) {
      case 'MATCHING_INTAKE': {
        const rows = await manager
          .getRepository(MatchingFeatureProfile)
          .createQueryBuilder('m')
          .where('m.created_at <= :cutoff', { cutoff: archiveCutoff })
          .andWhere('m.redacted_at IS NULL')
          .getMany();
        for (const row of rows) {
          const held = this.hasHold(holds, 'MATCHING_INTAKE', [
            { type: 'MATCHING_PROFILE', id: row.profile_id },
            { type: 'SERVICE_CASE', id: row.service_case_id },
            { type: 'PATIENT', id: row.actual_patient_id ?? row.owner_user_id },
          ]);
          if (held) {
            outcome.blocked_by_legal_hold_count += 1;
            continue;
          }
          if (!row.archived_at) {
            outcome.eligible_for_archival += 1;
            if (!dryRun) {
              row.archived_at = now;
              row.archive_reason = `retention_policy:${policy.policy_key}`;
              await manager.getRepository(MatchingFeatureProfile).save(row);
              outcome.archived_count += 1;
            }
          }
          if (
            row.created_at <= retentionCutoff &&
            (policy.deletion_mode === 'SOFT_REDACT' ||
              policy.deletion_mode === 'ANONYMIZE')
          ) {
            outcome.eligible_for_redaction_or_deletion += 1;
            if (!dryRun) {
              row.age_band = null;
              row.biological_sex_category = null;
              row.provenance_summary = {
                redacted: true,
                policy_key: policy.policy_key,
              };
              row.compatibility_result = { redacted: true };
              row.redacted_at = now;
              await manager.getRepository(MatchingFeatureProfile).save(row);
              outcome.redacted_or_deleted_count += 1;
            }
          }
        }
        break;
      }

      case 'CLINICAL_ANSWERS': {
        const sessions = await manager
          .getRepository(IntakeSession)
          .createQueryBuilder('s')
          .where('s.updated_at <= :cutoff', { cutoff: archiveCutoff })
          .andWhere('s.redacted_at IS NULL')
          .getMany();
        for (const session of sessions) {
          const held = this.hasHold(holds, 'CLINICAL_ANSWERS', [
            { type: 'INTAKE_SESSION', id: session.session_id },
            { type: 'SERVICE_CASE', id: session.case_id },
            {
              type: 'PATIENT',
              id: session.actual_patient_id ?? session.owner_user_id,
            },
          ]);
          if (held) {
            outcome.blocked_by_legal_hold_count += 1;
            continue;
          }
          if (!session.archived_at) {
            outcome.eligible_for_archival += 1;
            if (!dryRun) {
              session.archived_at = now;
              session.archive_reason = `retention_policy:${policy.policy_key}`;
              await manager.getRepository(IntakeSession).save(session);
              outcome.archived_count += 1;
            }
          }
          if (
            session.updated_at <= retentionCutoff &&
            (policy.deletion_mode === 'SOFT_REDACT' ||
              policy.deletion_mode === 'ANONYMIZE')
          ) {
            outcome.eligible_for_redaction_or_deletion += 1;
            if (!dryRun) {
              await manager
                .getRepository(IntakeAnswer)
                .createQueryBuilder()
                .update()
                .set({ value_encrypted: null, redacted_at: now })
                .where('session_id = :sid AND redacted_at IS NULL', {
                  sid: session.session_id,
                })
                .execute();
              session.redacted_at = now;
              await manager.getRepository(IntakeSession).save(session);
              outcome.redacted_or_deleted_count += 1;
            }
          }
        }
        break;
      }

      case 'CLINICAL_DOCUMENTS': {
        const docs = await manager
          .getRepository(CaseAttachment)
          .createQueryBuilder('att')
          .where('att.created_at <= :cutoff', { cutoff: archiveCutoff })
          .andWhere('att.deleted_at IS NULL')
          .getMany();
        for (const doc of docs) {
          const held = this.hasHold(holds, 'CLINICAL_DOCUMENTS', [
            { type: 'SERVICE_CASE', id: doc.case_id },
            { type: 'INTAKE_SESSION', id: doc.intake_session_id },
            { type: 'PATIENT', id: doc.owner_user_id },
          ]);
          if (held) {
            outcome.blocked_by_legal_hold_count += 1;
            continue;
          }
          if (!doc.archived_at) {
            outcome.eligible_for_archival += 1;
            if (!dryRun) {
              doc.archived_at = now;
              await manager.getRepository(CaseAttachment).save(doc);
              outcome.archived_count += 1;
            }
          }
          if (
            doc.created_at <= retentionCutoff &&
            policy.deletion_mode === 'DELETE_ALLOWED'
          ) {
            outcome.eligible_for_redaction_or_deletion += 1;
            if (!dryRun) {
              doc.deleted_at = now;
              doc.archived_at = doc.archived_at ?? now;
              await manager.getRepository(CaseAttachment).save(doc);
              outcome.redacted_or_deleted_count += 1;
            }
          }
        }
        break;
      }

      case 'DATA_ACCESS_REQUESTS': {
        const reqs = await manager
          .getRepository(DataAccessRequest)
          .createQueryBuilder('r')
          .where('r.created_at <= :cutoff', { cutoff: archiveCutoff })
          .andWhere('r.archived_at IS NULL')
          .getMany();
        for (const r of reqs) {
          const held = this.hasHold(holds, 'DATA_ACCESS_REQUESTS', [
            { type: 'SERVICE_CASE', id: r.case_id },
            {
              type: 'PATIENT',
              id:
                r.actual_patient_id ??
                r.patient_user_id ??
                r.patient_owner_user_id,
            },
          ]);
          if (held) {
            outcome.blocked_by_legal_hold_count += 1;
            continue;
          }
          outcome.eligible_for_archival += 1;
          if (!dryRun) {
            if (r.status === 'PENDING' && r.expires_at <= now) {
              r.status = 'EXPIRED';
            }
            r.archived_at = now;
            await manager.getRepository(DataAccessRequest).save(r);
            outcome.archived_count += 1;
          }
        }
        break;
      }

      case 'DATA_SHARING_GRANTS': {
        const grants = await manager
          .getRepository(DataSharingGrant)
          .createQueryBuilder('g')
          .where('g.created_at <= :cutoff', { cutoff: archiveCutoff })
          .andWhere('g.archived_at IS NULL')
          .getMany();
        for (const g of grants) {
          const held = this.hasHold(holds, 'DATA_SHARING_GRANTS', [
            { type: 'SERVICE_CASE', id: g.case_id },
            {
              type: 'PATIENT',
              id:
                g.actual_patient_id ??
                g.patient_user_id ??
                g.patient_owner_user_id,
            },
          ]);
          if (held) {
            outcome.blocked_by_legal_hold_count += 1;
            continue;
          }
          // Never delete consent/grant legal records — archive & mark expired only
          outcome.eligible_for_archival += 1;
          if (!dryRun) {
            if (g.status === 'ACTIVE' && g.expires_at <= now) {
              g.status = 'EXPIRED';
            }
            g.archived_at = now;
            await manager.getRepository(DataSharingGrant).save(g);
            outcome.archived_count += 1;
          }
        }
        break;
      }

      case 'AUDIT_LOGS':
      case 'CONSENT_RECORDS': {
        outcome.note =
          'IMMUTABLE_LEGAL_AUDIT_CATEGORY_ARCHIVE_ONLY_NO_MUTATION_OR_DELETE';
        break;
      }

      default: {
        outcome.note = 'COORDINATED_WITH_CANONICAL_ACCOUNT_DATA_BOUNDARY';
        break;
      }
    }

    return outcome;
  }
}
