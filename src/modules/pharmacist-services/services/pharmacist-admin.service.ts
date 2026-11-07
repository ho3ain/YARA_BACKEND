import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { User } from '../../../entities/auth/user.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { FileSignatureService } from '../../service-case/services/file-signature.service';
import { CasePaymentService } from '../../service-case/services/payment.service';
import { CaseWorkflowService } from '../../service-case/services/workflow.service';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { ServicePolicy } from '../../service-case/entities/service-catalog.entity';
import { CaseOutboxEvent } from '../../service-case/entities/financial.entity';
import {
  PHARMACIST_DOMAIN,
  requiredPositiveInt,
  requiredString,
  safeMetadata,
} from '../../service-case/services/helpers';
import { PharmacistEligibilityService } from './eligibility.service';
import {
  AssignmentOffer,
  PharmacistAvailability,
  PharmacistCapability,
  PharmacistCredential,
  PharmacistServiceProfile,
} from '../entities/pharmacist.entity';
import type {
  CreateCredentialDto,
  CreateProviderDto,
  ManualAssignDto,
  SetAvailabilityDto,
  SetCapabilityDto,
  SetProviderStatusDto,
} from '../dto/provider.dto';

/** Administrative provider management and operational reporting. */
@Injectable()
export class PharmacistAdminService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly signatures: FileSignatureService,
    private readonly payments: CasePaymentService,
    private readonly workflow: CaseWorkflowService,
    private readonly eligibility: PharmacistEligibilityService,
  ) {}

  private admin<T>(
    actor: AuthenticatedUser,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withAdmin(actor, work);
  }

  async createProvider(
    actor: AuthenticatedUser,
    dto: CreateProviderDto,
  ): Promise<PharmacistServiceProfile> {
    if (dto.maxActiveCases === undefined) {
      throw new BadRequestException('PROVIDER_CAPACITY_REQUIRED');
    }
    return this.admin(actor, async (manager) => {
      const user = await manager.getRepository(User).findOne({
        where: { user_id: dto.userId },
      });
      if (
        !user ||
        user.role !== UserRole.PHARMACIST ||
        user.status !== 'active'
      ) {
        throw new BadRequestException('ACTIVE_PHARMACIST_ACCOUNT_REQUIRED');
      }
      const canonical = await manager.getRepository(Pharmacist).findOne({
        where: { user_id: dto.userId },
      });
      if (!canonical)
        throw new NotFoundException('PHARMACIST_IDENTITY_NOT_FOUND');
      const repo = manager.getRepository(PharmacistServiceProfile);
      const existing = await repo.findOne({ where: { user_id: dto.userId } });
      if (existing) return existing;
      const row = await repo.save(
        repo.create({
          user_id: dto.userId,
          pharmacist_id: canonical.pharmacist_id,
          verification_status: 'pending',
          accepting_cases: false,
          free_form_enabled: dto.freeFormEnabled ?? false,
          max_active_cases: dto.maxActiveCases,
          specialties: dto.specialties ?? [],
          suspension_reason: null,
          verified_by: null,
          verified_at: null,
          last_assigned_at: null,
          settlement_metadata: null,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_provider_profile',
        entityId: row.provider_profile_id,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({ event: 'provider.created' }),
      });
      return row;
    });
  }

  async listProviders(
    actor: AuthenticatedUser,
  ): Promise<PharmacistServiceProfile[]> {
    return this.admin(actor, (manager) =>
      manager.getRepository(PharmacistServiceProfile).find(),
    );
  }

  async setProviderStatus(
    actor: AuthenticatedUser,
    providerId: string,
    dto: SetProviderStatusDto,
  ): Promise<PharmacistServiceProfile> {
    return this.admin(actor, async (manager) => {
      const repo = manager.getRepository(PharmacistServiceProfile);
      const profile = await repo.findOne({
        where: { provider_profile_id: providerId },
      });
      if (!profile) throw new NotFoundException('PROVIDER_NOT_FOUND');
      if (dto.status === 'verified') {
        const verified = await manager
          .getRepository(PharmacistCredential)
          .find({
            where: {
              provider_profile_id: providerId,
              verification_status: 'verified',
            },
          });
        if (!verified.length) {
          throw new ConflictException('CREDENTIALS_NOT_VERIFIED');
        }
        profile.verified_by = actor.user_id;
        profile.verified_at = new Date();
      }
      if (dto.status === 'suspended' || dto.status === 'rejected') {
        profile.accepting_cases = false;
      } else if (dto.acceptingCases !== undefined) {
        profile.accepting_cases = dto.acceptingCases;
      }
      profile.verification_status =
        dto.status as PharmacistServiceProfile['verification_status'];
      profile.suspension_reason =
        dto.status === 'suspended' ? (dto.reason ?? null) : null;
      await repo.save(profile);
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_provider_profile',
        entityId: providerId,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({
          event: 'provider.status_changed',
          status: dto.status,
        }),
      });
      return profile;
    });
  }

  private async privateFilePolicy(manager: EntityManager): Promise<{
    dir: string;
    maxBytes: number;
    allowedMimeTypes: string[];
  }> {
    const policy = await manager.getRepository(ServicePolicy).findOne({
      where: { domain: PHARMACIST_DOMAIN, key: 'files', active: true },
    });
    if (!policy)
      throw new ServiceUnavailableException('FILE_POLICY_NOT_CONFIGURED');
    const allowed = policy.config.allowed_mime_types;
    if (
      !Array.isArray(allowed) ||
      !allowed.every((v) => typeof v === 'string')
    ) {
      throw new ServiceUnavailableException('FILE_POLICY_NOT_CONFIGURED');
    }
    const dir = resolve(requiredString(policy.config, 'storage_dir'));
    return {
      dir,
      maxBytes: requiredPositiveInt(policy.config, 'max_bytes'),
      allowedMimeTypes: allowed,
    };
  }

  async addCredential(
    actor: AuthenticatedUser,
    providerId: string,
    dto: CreateCredentialDto,
  ): Promise<PharmacistCredential> {
    return this.admin(actor, async (manager) => {
      const profile = await manager
        .getRepository(PharmacistServiceProfile)
        .findOne({ where: { provider_profile_id: providerId } });
      if (!profile) throw new NotFoundException('PROVIDER_NOT_FOUND');
      const policy = await this.privateFilePolicy(manager);
      const detected = this.signatures.detect(
        dto.contentBase64,
        dto.declaredMimeType,
        {
          maxBytes: policy.maxBytes,
          allowedMimeTypes: policy.allowedMimeTypes,
        },
      );
      const key = randomUUID().replace(/-/g, '');
      await fs.mkdir(policy.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        join(policy.dir, key),
        this.encryption.encrypt(detected.bytes.toString('base64')),
        { mode: 0o600, flag: 'wx' },
      );
      const row = await manager.getRepository(PharmacistCredential).save(
        manager.getRepository(PharmacistCredential).create({
          provider_profile_id: providerId,
          credential_type: dto.credentialType,
          storage_key: key,
          mime_type: detected.mimeType,
          sha256: createHash('sha256').update(detected.bytes).digest('hex'),
          verification_status: 'pending',
          verified_by: null,
          verified_at: null,
          rejection_reason: null,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_credential',
        entityId: row.credential_id,
        action: 'attachment.uploaded',
        userId: actor.user_id,
        payload: safeMetadata({
          provider_id: providerId,
          credential_type: dto.credentialType,
        }),
      });
      return row;
    });
  }

  async verifyCredential(
    actor: AuthenticatedUser,
    providerId: string,
    credentialId: string,
    approved: boolean,
    reason?: string,
  ): Promise<PharmacistCredential> {
    return this.admin(actor, async (manager) => {
      const repo = manager.getRepository(PharmacistCredential);
      const row = await repo.findOne({
        where: { credential_id: credentialId, provider_profile_id: providerId },
      });
      if (!row) throw new NotFoundException('CREDENTIAL_NOT_FOUND');
      row.verification_status = approved ? 'verified' : 'rejected';
      row.verified_by = actor.user_id;
      row.verified_at = approved ? new Date() : null;
      row.rejection_reason = approved ? null : (reason ?? null);
      await repo.save(row);
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_credential',
        entityId: credentialId,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({
          event: approved ? 'credential.verified' : 'credential.rejected',
        }),
      });
      return row;
    });
  }

  async setCapability(
    actor: AuthenticatedUser,
    providerId: string,
    dto: SetCapabilityDto,
  ): Promise<PharmacistCapability> {
    return this.admin(actor, async (manager) => {
      const profile = await manager
        .getRepository(PharmacistServiceProfile)
        .findOne({ where: { provider_profile_id: providerId } });
      if (!profile) throw new NotFoundException('PROVIDER_NOT_FOUND');
      if (!dto.topicId && !dto.intentId) {
        throw new BadRequestException('CAPABILITY_SCOPE_REQUIRED');
      }
      const repo = manager.getRepository(PharmacistCapability);
      const row = await repo.save(
        repo.create({
          provider_profile_id: providerId,
          topic_id: dto.topicId ?? null,
          intent_id: dto.intentId ?? null,
          active: dto.active ?? true,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_capability',
        entityId: row.capability_id,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({ provider_id: providerId }),
      });
      return row;
    });
  }

  async setAvailability(
    actor: AuthenticatedUser,
    providerId: string,
    dto: SetAvailabilityDto,
  ): Promise<PharmacistAvailability> {
    if (dto.endMinute <= dto.startMinute) {
      throw new BadRequestException('INVALID_AVAILABILITY_WINDOW');
    }
    return this.admin(actor, async (manager) => {
      const profile = await manager
        .getRepository(PharmacistServiceProfile)
        .findOne({ where: { provider_profile_id: providerId } });
      if (!profile) throw new NotFoundException('PROVIDER_NOT_FOUND');
      const repo = manager.getRepository(PharmacistAvailability);
      const row = await repo.save(
        repo.create({
          provider_profile_id: providerId,
          weekday: dto.weekday,
          start_minute: dto.startMinute,
          end_minute: dto.endMinute,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'pharmacist_availability',
        entityId: row.availability_id,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({
          provider_id: providerId,
          weekday: dto.weekday,
        }),
      });
      return row;
    });
  }

  async manualAssign(
    actor: AuthenticatedUser,
    caseId: string,
    dto: ManualAssignDto,
  ): Promise<AssignmentOffer> {
    return this.admin(actor, async (manager) => {
      const cases = manager.getRepository(ServiceCase);
      const serviceCase = await cases.findOne({
        where: { case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (serviceCase.status !== 'awaiting_assignment') {
        throw new ConflictException('CASE_NOT_AWAITING_ASSIGNMENT');
      }
      const profile = await manager
        .getRepository(PharmacistServiceProfile)
        .findOne({ where: { user_id: dto.providerUserId } });
      if (!profile) throw new NotFoundException('PROVIDER_NOT_FOUND');
      // An administrative override changes WHO assigns, not WHETHER the
      // provider is qualified. Live eligibility is still mandatory.
      const assignmentConfig = await this.eligibility.assignmentConfig(manager);
      const evaluation = await this.eligibility.evaluate(
        manager,
        serviceCase,
        profile,
        assignmentConfig,
      );
      if (!evaluation.eligible) {
        throw new ConflictException(
          evaluation.disqualificationCode ?? 'PROVIDER_NOT_ELIGIBLE',
        );
      }
      const offers = manager.getRepository(AssignmentOffer);
      for (const row of await offers.find({
        where: { case_id: caseId, status: 'offered' },
      })) {
        row.status = 'superseded';
        row.resolved_at = new Date();
        await offers.save(row);
      }
      const policy = await manager.getRepository(ServicePolicy).findOne({
        where: { domain: PHARMACIST_DOMAIN, key: 'assignment', active: true },
      });
      if (!policy)
        throw new ServiceUnavailableException(
          'ASSIGNMENT_POLICY_NOT_CONFIGURED',
        );
      const ttl = requiredPositiveInt(policy.config, 'offer_ttl_minutes');
      const offer = await offers.save(
        offers.create({
          case_id: caseId,
          provider_user_id: dto.providerUserId,
          provider_profile_id: profile.provider_profile_id,
          status: 'offered',
          score: 0,
          selection_reason: safeMetadata({
            manual: true,
            reason_code: 'provided',
            admin_user_id: actor.user_id,
          }),
          manual: true,
          rejection_reason: null,
          expires_at: new Date(Date.now() + ttl * 60_000),
          resolved_at: null,
        }),
      );
      await this.audit.log({
        entityManager: manager,
        entityType: 'assignment_offer',
        entityId: offer.offer_id,
        action: 'administrative_override',
        userId: actor.user_id,
        payload: safeMetadata({
          event: 'assignment.manual',
          case_id: caseId,
          provider_user_id: dto.providerUserId,
        }),
      });
      return offer;
    });
  }

  async performanceReport(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    return this.admin(actor, async (manager) => {
      const rows = await manager.query<
        Array<{ status: string; count: string }>
      >(
        `SELECT status, COUNT(*)::text AS count FROM service_case.service_cases GROUP BY status`,
      );
      const average = await manager.query<
        Array<{ avg_seconds: string | null }>
      >(
        `SELECT AVG(EXTRACT(EPOCH FROM (accepted_at - submitted_at)))::text AS avg_seconds
         FROM service_case.service_cases WHERE accepted_at IS NOT NULL AND submitted_at IS NOT NULL`,
      );
      return {
        by_status: Object.fromEntries(
          rows.map((row) => [row.status, Number(row.count)]),
        ),
        average_acceptance_seconds: Number(average[0]?.avg_seconds ?? 0),
      };
    });
  }

  async financialReport(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    return this.admin(actor, async (manager) => {
      const rows = await manager.query<
        Array<{
          gross: string | null;
          commission: string | null;
          provider_share: string | null;
          refunds: string | null;
        }>
      >(
        `SELECT
           (SELECT SUM(amount_minor)::text FROM service_case.payments WHERE status IN ('succeeded','refunded','partially_refunded')) AS gross,
           (SELECT SUM(commission_minor)::text FROM service_case.payments WHERE status IN ('succeeded','refunded','partially_refunded')) AS commission,
           (SELECT SUM(provider_share_minor)::text FROM service_case.payments WHERE status IN ('succeeded','refunded','partially_refunded')) AS provider_share,
           (SELECT SUM(amount_minor)::text FROM service_case.refunds WHERE status = 'succeeded') AS refunds`,
      );
      const row = rows[0];
      return {
        gross_minor: Number(row?.gross ?? 0),
        commission_minor: Number(row?.commission ?? 0),
        provider_share_minor: Number(row?.provider_share ?? 0),
        refunded_minor: Number(row?.refunds ?? 0),
      };
    });
  }

  async auditReport(actor: AuthenticatedUser, page: number, limit: number) {
    return this.admin(actor, async (manager) => {
      const rows = await manager.getRepository(MedicalAuditLog).find({
        order: { created_at: 'DESC' },
      });
      const filtered = rows.filter(
        (row) =>
          row.entity_type.startsWith('service_case') ||
          row.entity_type.startsWith('pharmacist_') ||
          row.entity_type.startsWith('assignment_') ||
          row.entity_type.startsWith('catalog.') ||
          row.entity_type.startsWith('pricing') ||
          row.entity_type.startsWith('sla_'),
      );
      return {
        items: filtered.slice((page - 1) * limit, page * limit),
        total: filtered.length,
      };
    });
  }

  async outboxReport(actor: AuthenticatedUser) {
    return this.admin(actor, async (manager) => {
      const rows = await manager.getRepository(CaseOutboxEvent).find();
      return {
        by_status: Object.fromEntries(
          ['pending', 'failed', 'sent', 'dead'].map((status) => [
            status,
            rows.filter((row) => row.status === status).length,
          ]),
        ),
      };
    });
  }

  async problemCases(actor: AuthenticatedUser, page: number, limit: number) {
    return this.admin(actor, async (manager) => {
      const rows = (await manager.getRepository(ServiceCase).find()).filter(
        (row) =>
          row.sla_breached_at !== null || row.status === 'awaiting_assignment',
      );
      return {
        items: rows.slice((page - 1) * limit, page * limit).map((row) => ({
          case_id: row.case_id,
          case_number: row.case_number,
          status: row.status,
          sla_breached_at: row.sla_breached_at?.toISOString() ?? null,
          created_at: row.created_at?.toISOString() ?? null,
        })),
        total: rows.length,
      };
    });
  }

  async cancelCase(
    caseId: string,
    actor: AuthenticatedUser,
    reason: string,
  ): Promise<ServiceCase> {
    if (!reason.trim())
      throw new BadRequestException('CANCELLATION_REASON_REQUIRED');
    return this.admin(actor, async (manager) =>
      this.workflow.transition({
        manager,
        caseId,
        to: 'cancelled',
        actor,
        actorKind: 'admin',
        serviceContext: true,
        proof: { adminOverrideReason: reason },
        reason,
      }),
    );
  }

  requestRefund(
    caseId: string,
    actor: AuthenticatedUser,
    body: {
      amountMinor: number;
      reason: string;
      idempotencyKey: string;
    },
  ) {
    return this.payments.requestRefund(caseId, actor, body);
  }

  reconcile(caseId: string, actor: AuthenticatedUser) {
    return this.payments.reconcile(caseId, actor);
  }
}
