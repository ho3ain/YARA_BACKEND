import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, createHmac } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import sharp from 'sharp';
import { User } from '../../entities/auth/user.entity';
import { AuditService } from '../audit/services/audit.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { EncryptionService } from '../security/services/encryption.service';
import { RlsContextService } from '../security/services/rls-context.service';
import { AttachmentCryptoService } from '../service-case/services/attachment-crypto.service';
import {
  Notification,
  NotificationPriority,
  NotificationType,
} from '../../entities/notification/notification.entity';
import { NotificationChannel } from '../notification/enums/notification-channel.enum';
import { NotificationStatus } from '../notification/enums/notification-status.enum';
import {
  ProviderApplication,
  ProviderClaim,
  ProviderDocument,
  ProviderReview,
  ProviderSubmission,
  ProviderCatalogEntry,
  ProviderReferenceRevision,
  ProviderGovernancePolicy,
  ProviderServiceRequirement,
  ProviderServiceAuthorization,
  type ApplicationState,
  type ClaimDimension,
} from './provider.entities';
import {
  CLAIM_DIMENSIONS,
  type ProviderDraftDto,
  type ProviderReviewDto,
  type SaveProviderDraftDto,
  type SaveProviderCatalogDto,
  type ProviderClaimValidityDto,
  type ProviderActivityDto,
  type SaveProviderRequirementDto,
  type SaveProviderAuthorizationDto,
  SELF_DECLARABLE_CLAIM_DIMENSIONS,
  VERIFIED_EVIDENCE_CLAIM_DIMENSIONS,
} from './provider.dto';

import { PROVIDER_POLICY_CONFIG } from './provider.policy';
import { currentProviderAuthorityWithin } from '../security/services/provider-authority.service';

const EDITABLE: ApplicationState[] = ['DRAFT', 'NEEDS_CORRECTION', 'APPROVED'];
const TRANSITIONS: Partial<Record<ApplicationState, string[]>> = {
  SUBMITTED: ['UNDER_REVIEW', 'NEEDS_CORRECTION', 'REJECTED', 'ESCALATED'],
  REVIEW_QUEUE: ['UNDER_REVIEW', 'NEEDS_CORRECTION', 'REJECTED', 'ESCALATED'],
  UNDER_REVIEW: ['NEEDS_CORRECTION', 'REJECTED', 'ESCALATED', 'APPROVED'],
  ESCALATED: ['UNDER_REVIEW', 'NEEDS_CORRECTION', 'REJECTED'],
  REJECTED: ['UNDER_REVIEW'],
};

/** Private revision workflow on canonical accounts. No policy activation API.
 * Drafts and submitted evidence are not published and never confer authority.
 * All writes, audit and neutral in-app status events share ONE transaction. */
@Injectable()
export class ProviderFoundationService {
  constructor(
    private readonly db: DataSource,
    private readonly rls: RlsContextService,
    private readonly encryption: EncryptionService,
    private readonly files: AttachmentCryptoService,
    private readonly audit: AuditService,
  ) {}

  private async owner<T>(
    actor: AuthenticatedUser,
    fn: (m: EntityManager, u: User) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (m) => {
      await this.rls.applyActor(m, actor.user_id);
      const u = await m.getRepository(User).findOne({
        where: { user_id: actor.user_id, status: 'active' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!u || !['doctor', 'pharmacist'].includes(u.role))
        throw new ForbiddenException('PROVIDER_ACCOUNT_REQUIRED');
      const [channel] = await m.query<
        Array<{ channel: string; provider_type: string }>
      >(
        'SELECT channel,provider_type FROM auth.provider_registration_channels WHERE user_id=$1',
        [u.user_id],
      );
      if (
        channel?.channel !== 'panel' ||
        channel.provider_type !== String(u.role)
      )
        throw new ForbiddenException('PANEL_REGISTRATION_REQUIRED');
      return fn(m, u);
    });
  }
  private async staff<T>(
    actor: AuthenticatedUser,
    permission: string,
    fn: (m: EntityManager, u: User) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (m) => {
      await this.rls.applyActor(m, actor.user_id);
      const u = await m.getRepository(User).findOne({
        where: { user_id: actor.user_id, status: 'active' },
        lock: { mode: 'pessimistic_read' },
      });
      const [grant] = await m.query<Array<{ allowed: boolean }>>(
        'SELECT user_profiles.provider_has_permission($1) AS allowed',
        [permission],
      );
      if (
        !u ||
        !['admin', 'super_admin', 'support'].includes(u.role) ||
        !grant?.allowed
      )
        throw new ForbiddenException('PROVIDER_PERMISSION_REQUIRED');
      return fn(m, u);
    });
  }
  private async application(
    m: EntityManager,
    userId: string,
    version?: number,
  ): Promise<ProviderApplication> {
    const a = await m
      .getRepository(ProviderApplication)
      .createQueryBuilder('a')
      .addSelect(['a.draft_encrypted', 'a.license_fingerprint'])
      .where('a.user_id = :userId', { userId })
      .setLock('pessimistic_write')
      .getOne();
    if (!a) throw new NotFoundException('APPLICATION_NOT_FOUND');
    if (version !== undefined && a.version !== version)
      throw new ConflictException('APPLICATION_VERSION_CONFLICT');
    return a;
  }
  private async event(
    m: EntityManager,
    a: ProviderApplication,
    actorId: string,
    action: string,
  ): Promise<void> {
    await this.audit.log({
      entityType: 'provider_application',
      entityId: a.application_id,
      userId: actorId,
      action,
      entityManager: m,
      payload: { revision: a.revision, version: a.version, state: a.state },
    });
    if (action === 'provider.draft_saved') return;
    // Canonical in-app persistence is itself the durable delivery. There is no
    // external preview, queue handoff or health/document text in this event.
    await m.getRepository(Notification).insert({
      user_id: a.user_id,
      patient_id: null,
      custom_subject: 'وضعیت درخواست حرفه‌ای',
      custom_body:
        'وضعیت درخواست شما تغییر کرده است؛ جزئیات را در بخش ثبت‌نام مشاهده کنید.',
      channel: NotificationChannel.IN_APP,
      status: NotificationStatus.PENDING,
      type: NotificationType.SYSTEM,
      priority: NotificationPriority.MEDIUM,
      metadata: {
        category: 'provider_application',
        application_id: a.application_id,
      },
      idempotency_key: `provider:${a.application_id}:${a.version}:${action}`,
    });
  }
  private view(a: ProviderApplication) {
    return {
      application_id: a.application_id,
      provider_type: a.provider_type,
      state: a.state,
      version: a.version,
      revision: a.revision,
      approved_revision: a.approved_revision,
      eligibility_status: a.eligibility_status,
      draft: JSON.parse(
        this.encryption.decrypt(a.draft_encrypted),
      ) as ProviderDraftDto,
    };
  }
  async initialize(actor: AuthenticatedUser) {
    return this.owner(actor, async (m, u) => {
      // Serialize first creation on the existing account, not an invented identity.
      await m.query(
        'SELECT user_id FROM auth.users WHERE user_id=$1 FOR UPDATE',
        [u.user_id],
      );
      const existing = await m
        .getRepository(ProviderApplication)
        .findOne({ where: { user_id: u.user_id } });
      if (existing) return this.view(await this.application(m, u.user_id));
      const a = await m.getRepository(ProviderApplication).save(
        m.create(ProviderApplication, {
          user_id: u.user_id,
          provider_type: u.role as 'doctor' | 'pharmacist',
          state: 'DRAFT',
          version: 0,
          revision: 0,
          approved_revision: null,
          eligibility_status: 'active',
          license_fingerprint: null,
          draft_encrypted: this.encryption.encrypt(
            JSON.stringify({
              first_name: '',
              last_name: '',
              license_number: '',
              claims: [],
            }),
          ),
          created_at: new Date(),
          updated_at: new Date(),
        }),
      );
      await this.event(m, a, u.user_id, 'provider.application_started');
      return this.view(a);
    });
  }
  async me(actor: AuthenticatedUser) {
    return this.owner(actor, async (m) => {
      const a = await this.application(m, actor.user_id);
      const documents = await m.getRepository(ProviderDocument).find({
        where: { application_id: a.application_id },
        order: { created_at: 'ASC' },
      });
      const reviews = await m.getRepository(ProviderReview).find({
        where: { application_id: a.application_id },
        order: { created_at: 'ASC', review_id: 'ASC' },
        take: 200,
      });
      const claims = await m.getRepository(ProviderClaim).find({
        where: { application_id: a.application_id },
        order: { revision: 'ASC' },
      });
      const eligible = await currentProviderAuthorityWithin(
        m,
        actor.user_id,
        null,
      );
      const authorizations = await m.query<
        Array<{
          authorization_id: string;
          service_type_id: string;
          service_name_fa: string;
          status: string;
          requirement_version: number;
          current_requirement_version: number | null;
          expires_at: Date | null;
        }>
      >(
        `SELECT sa.authorization_id, sa.service_type_id, st.name_fa AS service_name_fa, sa.status,
                sa.requirement_version, req.version AS current_requirement_version, sa.expires_at
         FROM user_profiles.provider_service_authorizations sa
         JOIN service_case.service_types st ON st.service_type_id = sa.service_type_id
         LEFT JOIN user_profiles.provider_service_requirements req ON req.service_type_id = sa.service_type_id
         WHERE sa.application_id = $1
         ORDER BY st.name_fa ASC, sa.service_type_id ASC`,
        [a.application_id],
      );
      return {
        ...this.view(a),
        eligible,
        documents,
        reviews,
        claims,
        authorizations,
      };
    });
  }
  async save(actor: AuthenticatedUser, dto: SaveProviderDraftDto) {
    return this.owner(actor, async (m) => {
      const a = await this.application(m, actor.user_id, dto.expected_version);
      if (!EDITABLE.includes(a.state))
        throw new ConflictException('APPLICATION_NOT_EDITABLE');
      // Copy allowlisted fields: client verification flags and actor ids never persist.
      const draft: ProviderDraftDto = {
        first_name: dto.draft.first_name.trim(),
        last_name: dto.draft.last_name.trim(),
        license_number: dto.draft.license_number.trim(),
        claims: dto.draft.claims.map((c) => ({
          dimension: c.dimension,
          value: c.value.trim(),
          catalog_entry_id: c.catalog_entry_id,
          document_ids: [...c.document_ids],
        })),
      };
      a.draft_encrypted = this.encryption.encrypt(JSON.stringify(draft));
      a.version++;
      a.updated_at = new Date();
      await m.save(a);
      await this.event(m, a, actor.user_id, 'provider.draft_saved');
      return this.view(a);
    });
  }
  private fingerprint(value: string): string {
    // License identifiers have low entropy: use keyed MAC, not an enumerable hash.
    const key = process.env.MEDICAL_DATA_KEY;
    if (!key || !/^[0-9a-f]{64}$/i.test(key))
      throw new ForbiddenException('CRYPTO_NOT_CONFIGURED');
    return createHmac('sha256', Buffer.from(key, 'hex'))
      .update('provider-license:v1:')
      .update(value.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase())
      .digest('hex');
  }
  async submit(actor: AuthenticatedUser, version: number) {
    return this.owner(actor, async (m) => {
      const a = await this.application(m, actor.user_id, version);
      if (!EDITABLE.includes(a.state))
        throw new ConflictException('APPLICATION_NOT_EDITABLE');
      const draft = this.view(a).draft;
      if (
        !draft.first_name ||
        !draft.last_name ||
        !draft.license_number ||
        !draft.claims.some((c) => c.dimension === 'identity') ||
        !draft.claims.some((c) => c.dimension === 'credential')
      )
        throw new BadRequestException('IDENTITY_AND_CREDENTIAL_REQUIRED');
      const next = a.revision + 1;
      const claims: ProviderClaim[] = [];
      for (const c of draft.claims) {
        if (!CLAIM_DIMENSIONS.includes(c.dimension))
          throw new BadRequestException('INVALID_CLAIM_DIMENSION');
        let entry: ProviderCatalogEntry | null = null;
        if (c.catalog_entry_id) {
          entry = await m.getRepository(ProviderCatalogEntry).findOne({
            where: {
              entry_id: c.catalog_entry_id,
              status: 'active',
              provider_type: a.provider_type,
            },
          });
          if (!entry)
            throw new BadRequestException('CATALOG_NOT_ACTIVE_OR_UNAVAILABLE');
          if (entry.kind !== c.dimension)
            throw new BadRequestException(
              `CATALOG_WRONG_DIMENSION:${entry.kind}:${c.dimension}`,
            );
        } else if (
          ['specialty', 'subspecialty', 'qualification'].includes(c.dimension)
        )
          throw new BadRequestException('CATALOG_ENTRY_REQUIRED');
        if (
          (entry?.evidence_required ||
            c.dimension === 'identity' ||
            c.dimension === 'credential') &&
          !c.document_ids.length
        )
          throw new BadRequestException('PRIVATE_EVIDENCE_REQUIRED');
        for (const id of c.document_ids) {
          const d = await m.getRepository(ProviderDocument).findOne({
            where: {
              document_id: id,
              application_id: a.application_id,
              user_id: actor.user_id,
              dimension: c.dimension,
            },
          });
          if (!d)
            throw new BadRequestException(
              'DOCUMENT_NOT_OWNED_OR_WRONG_DIMENSION',
            );
        }
        claims.push(
          m.create(ProviderClaim, {
            application_id: a.application_id,
            user_id: actor.user_id,
            revision: next,
            dimension: c.dimension,
            catalog_entry_id: entry?.entry_id ?? null,
            catalog_version: entry?.version ?? null,
            value_encrypted: this.encryption.encrypt(c.value),
            document_ids: c.document_ids,
            status: 'submitted',
            provenance: 'self_declared',
            version: 0,
            valid_from: null,
            expires_at: null,
            reviewed_by: null,
          }),
        );
      }
      const license = this.fingerprint(draft.license_number);
      const [duplicate] = await m.query<Array<{ application_id: string }>>(
        'SELECT application_id FROM user_profiles.provider_applications WHERE provider_type=$1 AND license_fingerprint=$2 AND user_id<>$3',
        [a.provider_type, license, actor.user_id],
      );
      // RLS may hide another applicant: unique index remains the race-safe backstop.
      if (duplicate)
        throw new ConflictException('PROVIDER_IDENTITY_ALREADY_SUBMITTED');
      a.license_fingerprint = license;
      a.revision = next;
      a.version++;
      a.state = 'SUBMITTED';
      a.updated_at = new Date();
      try {
        await m.save(a);
      } catch (e: unknown) {
        if ((e as { code?: string }).code === '23505')
          throw new ConflictException('PROVIDER_IDENTITY_ALREADY_SUBMITTED');
        throw e;
      }
      const payload = JSON.stringify(draft);
      await m.getRepository(ProviderSubmission).insert({
        application_id: a.application_id,
        user_id: actor.user_id,
        revision: next,
        payload_encrypted: this.encryption.encrypt(payload),
        fingerprint: createHash('sha256').update(payload).digest('hex'),
        submitted_at: new Date(),
      });
      await m.save(claims);
      await this.event(m, a, actor.user_id, 'provider.submitted');
      return this.view(a);
    });
  }
  async upload(
    actor: AuthenticatedUser,
    dimension: ClaimDimension,
    version: number,
    file: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    if (
      !CLAIM_DIMENSIONS.includes(dimension) ||
      !file?.buffer.length ||
      file.buffer.length > 3 * 1024 * 1024
    )
      throw new BadRequestException('PRIVATE_IMAGE_REQUIRED_MAX_3_MB');
    const allowed: Record<string, string> = {
      'image/jpeg': 'jpeg',
      'image/png': 'png',
      'image/webp': 'webp',
    };
    if (!allowed[file.mimetype])
      throw new BadRequestException('DOCUMENT_FORMAT_NOT_SUPPORTED');
    let bytes: Buffer;
    try {
      const image = sharp(file.buffer, {
        limitInputPixels: 20_000_000,
        failOn: 'error',
      });
      const meta = await image.metadata();
      if (meta.format !== allowed[file.mimetype] || (meta.pages ?? 1) !== 1)
        throw new Error('format');
      // Preserve aspect ratio and evidence edges. A public avatar crop is NOT
      // suitable for identity evidence. Re-encode strips metadata/scripts.
      bytes = await image
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 92 })
        .toBuffer();
      if (bytes.length > 3 * 1024 * 1024) throw new Error('size');
    } catch {
      throw new BadRequestException('DOCUMENT_INVALID_OR_OVERSIZED');
    }
    return this.owner(actor, async (m) => {
      const a = await this.application(m, actor.user_id, version);
      if (!EDITABLE.includes(a.state))
        throw new ConflictException('APPLICATION_NOT_EDITABLE');
      const hash = createHash('sha256').update(bytes).digest('hex');
      const existing = await m
        .getRepository(ProviderDocument)
        .findOne({ where: { user_id: actor.user_id, sha256: hash } });
      if (existing) {
        if (existing.dimension !== dimension)
          throw new ConflictException(
            'DOCUMENT_ALREADY_USED_FOR_OTHER_DIMENSION',
          );
        return { document: existing, version: a.version };
      }
      if (
        (await m
          .getRepository(ProviderDocument)
          .count({ where: { application_id: a.application_id } })) >= 40
      )
        throw new BadRequestException('DOCUMENT_LIMIT_REACHED');
      const d = await m.getRepository(ProviderDocument).save(
        m.create(ProviderDocument, {
          user_id: actor.user_id,
          application_id: a.application_id,
          dimension,
          mime_type: 'image/webp',
          size_bytes: bytes.length,
          sha256: hash,
          processing: 'sanitized_image',
          content_encrypted: this.files.encryptFile(bytes),
          created_at: new Date(),
        }),
      );
      a.version++;
      a.updated_at = new Date();
      await m.save(a);
      await this.event(m, a, actor.user_id, 'provider.document_uploaded');
      // select:false is not honored on save's returned instance.
      const { content_encrypted: _privateContent, ...document } = d;
      void _privateContent;
      return { document, version: a.version };
    });
  }
  async document(
    actor: AuthenticatedUser,
    id: string,
    staff = false,
  ): Promise<Buffer> {
    const read = async (m: EntityManager) => {
      const d = await m
        .getRepository(ProviderDocument)
        .createQueryBuilder('d')
        .addSelect('d.content_encrypted')
        .where('d.document_id=:id', { id })
        .getOne();
      if (!d || (!staff && d.user_id !== actor.user_id))
        throw new NotFoundException('DOCUMENT_NOT_FOUND');
      await this.audit.log({
        entityType: 'provider_document',
        entityId: d.document_id,
        userId: actor.user_id,
        action: 'provider.document_viewed',
        entityManager: m,
        payload: { application_id: d.application_id },
      });
      return this.files.decryptFile(d.content_encrypted);
    };
    return staff
      ? this.staff(actor, 'provider.document.read', read)
      : this.owner(actor, read);
  }
  async queue(
    actor: AuthenticatedUser,
    page: number,
    filters?: {
      provider_type?: string;
      state?: string;
      eligibility_status?: string;
    },
  ) {
    return this.staff(actor, 'provider.review.read', async (m) => {
      const p = Number.isInteger(page) && page > 0 ? page : 1;
      const qb = m
        .getRepository(ProviderApplication)
        .createQueryBuilder('a')
        .orderBy('a.updated_at', 'DESC')
        .addOrderBy('a.application_id', 'ASC')
        .take(50)
        .skip((p - 1) * 50);
      if (
        filters?.provider_type &&
        ['doctor', 'pharmacist'].includes(filters.provider_type)
      ) {
        qb.andWhere('a.provider_type = :providerType', {
          providerType: filters.provider_type,
        });
      }
      if (
        filters?.state &&
        [
          'DRAFT',
          'SUBMITTED',
          'REVIEW_QUEUE',
          'UNDER_REVIEW',
          'APPROVED',
          'NEEDS_CORRECTION',
          'REJECTED',
          'ESCALATED',
        ].includes(filters.state)
      ) {
        qb.andWhere('a.state = :state', { state: filters.state });
      }
      if (
        filters?.eligibility_status &&
        ['active', 'suspended', 'revoked'].includes(filters.eligibility_status)
      ) {
        qb.andWhere('a.eligibility_status = :eligibilityStatus', {
          eligibilityStatus: filters.eligibility_status,
        });
      }
      const [items, total] = await qb.getManyAndCount();
      const eligibleIds = new Set<string>();
      if (items.length) {
        const rows = await m.query<Array<{ user_id: string }>>(
          'SELECT uid AS user_id FROM unnest($1::uuid[]) AS uid WHERE user_profiles.provider_is_eligible(uid, NULL)',
          [[...new Set(items.map((x) => x.user_id))]],
        );
        for (const r of rows) eligibleIds.add(r.user_id);
      }
      return {
        items: items.map((item) => ({
          ...item,
          eligible: eligibleIds.has(item.user_id),
        })),
        total,
        page: p,
        limit: 50,
      };
    });
  }
  async reviewDetail(actor: AuthenticatedUser, applicationId: string) {
    return this.staff(actor, 'provider.review.read', async (m) => {
      const a = await m
        .getRepository(ProviderApplication)
        .findOne({ where: { application_id: applicationId } });
      if (!a) throw new NotFoundException('APPLICATION_NOT_FOUND');
      // Immutable submitted revision, not later owner edits to the draft.
      const submission = await m
        .getRepository(ProviderSubmission)
        .createQueryBuilder('s')
        .addSelect('s.payload_encrypted')
        .where('s.application_id=:id AND s.revision=:revision', {
          id: applicationId,
          revision: a.revision,
        })
        .getOne();
      const rawClaims = await m
        .getRepository(ProviderClaim)
        .createQueryBuilder('c')
        .addSelect('c.value_encrypted')
        .where('c.application_id=:id AND c.revision=:revision', {
          id: applicationId,
          revision: a.revision,
        })
        .orderBy('c.dimension', 'ASC')
        .addOrderBy('c.claim_id', 'ASC')
        .getMany();
      const catalogIds = [
        ...new Set(
          rawClaims
            .map((c) => c.catalog_entry_id)
            .filter((entryId): entryId is string => Boolean(entryId)),
        ),
      ];
      const catalogEntries = catalogIds.length
        ? await m
            .getRepository(ProviderCatalogEntry)
            .findBy(catalogIds.map((entry_id) => ({ entry_id })))
        : [];
      const catalogMap = new Map(catalogEntries.map((e) => [e.entry_id, e]));
      const claims = rawClaims.map((c) => {
        const { value_encrypted, ...rest } = c;
        const entry = c.catalog_entry_id
          ? catalogMap.get(c.catalog_entry_id)
          : undefined;
        return {
          ...rest,
          submitted_value: this.encryption.decrypt(value_encrypted),
          catalog_label_fa: entry?.label_fa ?? null,
          catalog_status: entry?.status ?? null,
        };
      });
      const reviews = await m.getRepository(ProviderReview).find({
        where: { application_id: applicationId },
        order: { created_at: 'ASC', review_id: 'ASC' },
        take: 200,
      });
      return {
        application: a,
        submitted: submission
          ? (JSON.parse(
              this.encryption.decrypt(submission.payload_encrypted),
            ) as ProviderDraftDto)
          : null,
        claims,
        reviews,
      };
    });
  }
  async review(
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ProviderReviewDto,
  ) {
    return this.staff(
      actor,
      dto.state === 'APPROVED'
        ? 'provider.review.approve'
        : 'provider.review.work',
      async (m, u) => {
        const row = await m
          .getRepository(ProviderApplication)
          .findOne({ where: { application_id: applicationId } });
        if (!row) throw new NotFoundException('APPLICATION_NOT_FOUND');
        if (row.user_id === u.user_id)
          throw new ForbiddenException('SELF_REVIEW_FORBIDDEN');
        const subject = await m.getRepository(User).findOne({
          where: { user_id: row.user_id },
          lock: { mode: 'pessimistic_read' },
        });
        if (
          dto.state === 'APPROVED' &&
          (!subject ||
            subject.status !== 'active' ||
            String(subject.role) !== row.provider_type)
        )
          throw new ConflictException(
            'CURRENT_ACTIVE_PROVIDER_ACCOUNT_REQUIRED',
          );
        const a = await this.application(m, row.user_id, dto.expected_version);
        if (!TRANSITIONS[a.state]?.includes(dto.state))
          throw new ConflictException('INVALID_REVIEW_TRANSITION');
        if (
          dto.reason.trim().length < 3 ||
          dto.evidence_source.trim().length < 3
        )
          throw new BadRequestException('ATTRIBUTABLE_REVIEW_REASON_REQUIRED');
        let policyId: string | null = null;
        if (dto.state === 'APPROVED') {
          const policies = await m
            .getRepository(ProviderGovernancePolicy)
            .find({ order: { version: 'DESC' } });
          for (const [key, config] of Object.entries(PROVIDER_POLICY_CONFIG)) {
            const policy = policies.find((p) => p.key === key);
            if (
              !policy ||
              policy.status !== 'approved' ||
              JSON.stringify(
                policy.config,
                Object.keys(policy.config).sort(),
              ) !== JSON.stringify(config, Object.keys(config).sort())
            )
              throw new ConflictException(
                'CURRENT_PRODUCT_POLICY_NOT_RECORDED',
              );
          }
          policyId = policies.find((p) => p.key === 'review')!.policy_id;
          const claims = await m.getRepository(ProviderClaim).find({
            where: { application_id: a.application_id, revision: a.revision },
            lock: { mode: 'pessimistic_write' },
          });
          const decisions = dto.claim_decisions ?? [];
          if (
            !claims.length ||
            decisions.length !== claims.length ||
            new Set(decisions.map((d) => d.claim_id)).size !== claims.length ||
            decisions.some(
              (d) => !claims.some((c) => c.claim_id === d.claim_id),
            )
          )
            throw new BadRequestException(
              'EXPLICIT_DECISION_FOR_EVERY_CURRENT_CLAIM_REQUIRED',
            );
          for (const c of claims) {
            const d = decisions.find((d) => d.claim_id === c.claim_id)!;
            if (c.version !== d.expected_version)
              throw new ConflictException('CLAIM_VERSION_CONFLICT');
            if (
              SELF_DECLARABLE_CLAIM_DIMENSIONS.includes(
                c.dimension as (typeof SELF_DECLARABLE_CLAIM_DIMENSIONS)[number],
              ) &&
              d.status !== 'self_declared'
            )
              throw new BadRequestException(
                'SELF_DECLARED_CLAIM_REQUIRES_NO_APPROVAL',
              );
            if (
              VERIFIED_EVIDENCE_CLAIM_DIMENSIONS.includes(
                c.dimension as (typeof VERIFIED_EVIDENCE_CLAIM_DIMENSIONS)[number],
              ) &&
              d.status !== 'verified' &&
              d.status !== 'rejected'
            )
              throw new BadRequestException('REVIEWED_CLAIM_DECISION_REQUIRED');
            if (d.status === 'verified') {
              this.validateValidity(
                { ...d, valid_from: d.valid_from ?? new Date().toISOString() },
                false,
              );
              if (
                [
                  'identity',
                  'credential',
                  'education',
                  'practice_center',
                ].includes(c.dimension) &&
                !c.document_ids.length
              )
                throw new BadRequestException('PRIVATE_EVIDENCE_REQUIRED');
              if (c.catalog_entry_id) {
                const cat = await m
                  .getRepository(ProviderCatalogEntry)
                  .findOne({
                    where: { entry_id: c.catalog_entry_id },
                  });
                if (
                  !cat ||
                  cat.status !== 'active' ||
                  cat.version !== c.catalog_version ||
                  cat.provider_type !== a.provider_type ||
                  cat.kind !== c.dimension
                )
                  throw new ConflictException('CLAIM_CATALOG_NOT_CURRENT');
              }
            }
          }
          for (const dimension of ['identity', 'credential'])
            if (
              !claims.some(
                (c) =>
                  c.dimension === dimension &&
                  decisions.find((d) => d.claim_id === c.claim_id)?.status ===
                    'verified',
              )
            )
              throw new BadRequestException(
                'CURRENT_IDENTITY_AND_CREDENTIAL_VERIFICATION_REQUIRED',
              );
          for (const c of claims) {
            const d = decisions.find((d) => d.claim_id === c.claim_id)!;
            const previous = c.status;
            c.status = d.status;
            c.provenance =
              d.status === 'self_declared' ? 'self_declared' : 'human_reviewed';
            c.valid_from =
              d.status === 'verified'
                ? new Date(d.valid_from ?? new Date().toISOString())
                : null;
            c.expires_at =
              d.status === 'verified' && d.expires_at
                ? new Date(d.expires_at)
                : null;
            c.reviewed_by = u.user_id;
            c.version++;
            await m.save(c);
            await m.getRepository(ProviderReview).insert({
              application_id: a.application_id,
              user_id: a.user_id,
              claim_id: c.claim_id,
              revision: a.revision,
              reviewer_id: u.user_id,
              reviewer_role: u.role,
              authority: 'provider.review.approve',
              previous_state: previous,
              new_state: c.status,
              reason: dto.reason.trim(),
              evidence_source: dto.evidence_source.trim(),
              document_ids: c.document_ids,
              valid_from: c.valid_from,
              expires_at: c.expires_at,
              policy_id: policyId,
              created_at: new Date(),
            });
          }
          a.approved_revision = a.revision;
        }
        await m.getRepository(ProviderReview).insert({
          application_id: a.application_id,
          user_id: a.user_id,
          claim_id: null,
          revision: a.revision,
          reviewer_id: u.user_id,
          reviewer_role: u.role,
          authority:
            dto.state === 'APPROVED'
              ? 'provider.review.approve'
              : 'provider.review.work',
          previous_state: a.state,
          new_state: dto.state,
          reason: dto.reason.trim(),
          evidence_source: dto.evidence_source.trim(),
          document_ids: [],
          valid_from: null,
          expires_at: null,
          policy_id: policyId,
          created_at: new Date(),
        });
        a.state = dto.state as ApplicationState;
        a.version++;
        a.updated_at = new Date();
        await m.save(a);
        if (a.provider_type === 'doctor') {
          if (dto.state === 'APPROVED') {
            await m.query(
              `UPDATE user_profiles.doctors
               SET verification_status = 'APPROVED',
                   verified_at = now(),
                   verified_by = $2,
                   verified_note = $3
               WHERE user_id = $1`,
              [a.user_id, u.user_id, dto.reason.trim()],
            );
          } else if (dto.state === 'REJECTED' && a.approved_revision === null) {
            await m.query(
              `UPDATE user_profiles.doctors
               SET verification_status = 'REJECTED',
                   verified_at = now(),
                   verified_by = $2,
                   verified_note = $3
               WHERE user_id = $1`,
              [a.user_id, u.user_id, dto.reason.trim()],
            );
          }
        }
        await this.event(m, a, actor.user_id, 'provider.reviewed');
        return {
          application_id: a.application_id,
          state: a.state,
          version: a.version,
          revision: a.revision,
        };
      },
    );
  }
  private validateValidity(
    d: { valid_from?: string; expires_at?: string },
    requireExpiry: boolean,
  ): void {
    const start = d.valid_from ? new Date(d.valid_from).getTime() : NaN;
    const end = d.expires_at ? new Date(d.expires_at).getTime() : NaN;
    if (
      !Number.isFinite(start) ||
      start > Date.now() ||
      (requireExpiry && !Number.isFinite(end)) ||
      (d.expires_at &&
        (!Number.isFinite(end) || end <= Date.now() || end <= start))
    )
      throw new BadRequestException('EXPLICIT_CURRENT_VALIDITY_REQUIRED');
  }
  async activity(actor: AuthenticatedUser, userId: string) {
    return this.staff(actor, 'provider.activity.manage', async (m) => {
      const a = await m
        .getRepository(ProviderApplication)
        .findOneBy({ user_id: userId });
      if (!a) throw new NotFoundException('APPLICATION_NOT_FOUND');
      return {
        user_id: a.user_id,
        application_id: a.application_id,
        provider_type: a.provider_type,
        version: a.version,
        eligibility_status: a.eligibility_status,
        state: a.state,
      };
    });
  }
  async setActivity(
    actor: AuthenticatedUser,
    userId: string,
    dto: ProviderActivityDto,
  ) {
    return this.staff(actor, 'provider.activity.manage', async (m, u) => {
      if (userId === u.user_id)
        throw new ForbiddenException('SELF_ACTIVITY_CHANGE_FORBIDDEN');
      await m.getRepository(User).findOne({
        where: { user_id: userId },
        lock: { mode: 'pessimistic_read' },
      });
      const a = await this.application(m, userId, dto.expected_version);
      if (dto.reason.trim().length < 3)
        throw new BadRequestException('ACTIVITY_REASON_REQUIRED');
      const previous = a.eligibility_status;
      a.eligibility_status = dto.status;
      a.version++;
      a.updated_at = new Date();
      await m.save(a);
      if (dto.status === 'active') {
        const [row] = await m.query<Array<{ allowed: boolean }>>(
          'SELECT user_profiles.provider_is_eligible($1,NULL) AS allowed',
          [userId],
        );
        if (!row?.allowed)
          throw new ConflictException(
            'CURRENT_REVIEWED_AUTHORITY_REQUIRED_FOR_REACTIVATION',
          );
      }
      await this.audit.log({
        entityType: 'provider_application',
        entityId: a.application_id,
        userId: u.user_id,
        action: 'provider.activity_changed',
        entityManager: m,
        payload: {
          previous,
          status: a.eligibility_status,
          version: a.version,
          reason: dto.reason.trim(),
        },
      });
      return {
        user_id: a.user_id,
        application_id: a.application_id,
        provider_type: a.provider_type,
        version: a.version,
        eligibility_status: a.eligibility_status,
        state: a.state,
      };
    });
  }
  async policies(actor: AuthenticatedUser) {
    return this.staff(actor, 'provider.review.read', async (m) => ({
      decisions: PROVIDER_POLICY_CONFIG,
      records: await m
        .getRepository(ProviderGovernancePolicy)
        .find({ order: { key: 'ASC', version: 'DESC' } }),
    }));
  }
  async recordPolicies(actor: AuthenticatedUser, reference: string) {
    return this.staff(actor, 'provider.review.approve', async (m, u) => {
      if (reference.trim().length < 3)
        throw new BadRequestException('POLICY_REFERENCE_REQUIRED');
      await m.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('yara:provider-policies',0))",
      );
      const repo = m.getRepository(ProviderGovernancePolicy);
      for (const [key, config] of Object.entries(PROVIDER_POLICY_CONFIG)) {
        const existing = await repo.findOne({
          where: { key },
          order: { version: 'DESC' },
        });
        if (
          existing &&
          existing.status === 'approved' &&
          JSON.stringify(
            existing.config,
            Object.keys(existing.config).sort(),
          ) === JSON.stringify(config, Object.keys(config).sort())
        )
          continue;
        const latest = await repo.findOne({
          where: { key },
          order: { version: 'DESC' },
        });
        const saved = await repo.save(
          repo.create({
            key,
            version: (latest?.version ?? 0) + 1,
            config,
            status: 'approved',
            approved_by: u.user_id,
            approval_reference: reference.trim(),
            approved_at: new Date(),
          }),
        );
        await this.audit.log({
          entityType: 'provider_policy',
          entityId: saved.policy_id,
          userId: u.user_id,
          action: 'provider.policy_recorded',
          entityManager: m,
          payload: { key, version: saved.version },
        });
      }
      return repo.find({
        where: { status: 'approved' },
        order: { key: 'ASC' },
      });
    });
  }
  async claimValidity(
    actor: AuthenticatedUser,
    claimId: string,
    dto: ProviderClaimValidityDto,
  ) {
    return this.staff(actor, 'provider.review.approve', async (m, u) => {
      const existing = await m
        .getRepository(ProviderClaim)
        .findOneBy({ claim_id: claimId });
      if (!existing) throw new NotFoundException('CLAIM_NOT_FOUND');
      if (existing.user_id === u.user_id)
        throw new ForbiddenException('SELF_REVIEW_FORBIDDEN');
      const a = await this.application(m, existing.user_id);
      const c = await m.getRepository(ProviderClaim).findOne({
        where: { claim_id: claimId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!c || c.version !== dto.expected_version)
        throw new ConflictException('CLAIM_VERSION_CONFLICT');
      if (
        c.revision !== a.approved_revision ||
        c.dimension === 'practice_location' ||
        !c.reviewed_by ||
        c.provenance !== 'human_reviewed'
      )
        throw new ConflictException('CURRENT_REVIEWED_CLAIM_REQUIRED');
      if (c.status === 'revoked')
        throw new ConflictException('REVOKED_EVIDENCE_REQUIRES_NEW_SUBMISSION');
      if (dto.reason.trim().length < 3 || dto.evidence_source.trim().length < 3)
        throw new BadRequestException('ATTRIBUTABLE_REVIEW_REASON_REQUIRED');
      const validity = {
        valid_from:
          dto.valid_from ??
          c.valid_from?.toISOString() ??
          new Date().toISOString(),
        expires_at: dto.expires_at ?? c.expires_at?.toISOString(),
      };
      if (dto.status === 'verified') this.validateValidity(validity, false);
      const previous = c.status;
      if (dto.status === 'verified') {
        c.valid_from = new Date(validity.valid_from);
        c.expires_at = validity.expires_at
          ? new Date(validity.expires_at)
          : null;
      }
      c.status = dto.status;
      c.reviewed_by = u.user_id;
      c.version++;
      await m.save(c);
      await m.getRepository(ProviderReview).insert({
        application_id: a.application_id,
        user_id: a.user_id,
        claim_id: c.claim_id,
        revision: c.revision,
        reviewer_id: u.user_id,
        reviewer_role: u.role,
        authority: 'provider.review.approve',
        previous_state: previous,
        new_state: c.status,
        reason: dto.reason.trim(),
        evidence_source: dto.evidence_source.trim(),
        document_ids: c.document_ids,
        valid_from: c.valid_from,
        expires_at: c.expires_at,
        policy_id: null,
        created_at: new Date(),
      });
      await this.audit.log({
        entityType: 'provider_claim',
        entityId: c.claim_id,
        userId: u.user_id,
        action: 'provider.claim_validity_changed',
        entityManager: m,
        payload: { status: c.status, version: c.version },
      });
      return c;
    });
  }
  async requirements(actor: AuthenticatedUser) {
    return this.staff(actor, 'provider.catalog.manage', async (m) => ({
      items: await m
        .getRepository(ProviderServiceRequirement)
        .find({ order: { service_type_id: 'ASC' }, take: 200 }),
    }));
  }
  async requirementHistory(actor: AuthenticatedUser, id: string) {
    return this.staff(actor, 'provider.catalog.manage', async (m) => {
      const entry = await m
        .getRepository(ProviderServiceRequirement)
        .findOneBy({ requirement_id: id });
      if (!entry) throw new NotFoundException('SERVICE_REQUIREMENT_NOT_FOUND');
      return {
        entry,
        history: await m.getRepository(ProviderReferenceRevision).find({
          where: { reference_kind: 'requirement', reference_id: id },
          order: { version: 'DESC' },
          take: 200,
        }),
      };
    });
  }
  async saveRequirement(
    actor: AuthenticatedUser,
    dto: SaveProviderRequirementDto,
    id?: string,
  ) {
    return this.staff(actor, 'provider.catalog.manage', async (m, u) => {
      await m.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('yara:provider-catalog',0))",
      );
      const repo = m.getRepository(ProviderServiceRequirement);
      const current = id
        ? await repo.findOne({
            where: { requirement_id: id },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      if (id && !current)
        throw new NotFoundException('SERVICE_REQUIREMENT_NOT_FOUND');
      if ((current?.version ?? 0) !== dto.expected_version)
        throw new ConflictException('REQUIREMENT_VERSION_CONFLICT');
      if (
        current &&
        (current.service_type_id !== dto.service_type_id ||
          current.provider_type !== dto.provider_type)
      )
        throw new ConflictException('SERVICE_REQUIREMENT_IDENTITY_IMMUTABLE');
      if (
        !current &&
        (await repo.findOneBy({ service_type_id: dto.service_type_id }))
      )
        throw new ConflictException('SERVICE_REQUIREMENT_EXISTS');
      const [service] = await m.query<
        Array<{ active: boolean; approval_status: string; domain: string }>
      >(
        'SELECT active,approval_status,domain FROM service_case.service_types WHERE service_type_id=$1 FOR SHARE',
        [dto.service_type_id],
      );
      if (!service) throw new BadRequestException('SERVICE_TYPE_NOT_FOUND');
      if (
        dto.source_reference.trim().length < 3 ||
        dto.reason.trim().length < 3 ||
        dto.description.trim().length < 3 ||
        !dto.consultation_mode.trim()
      )
        throw new BadRequestException('SOURCED_SERVICE_REQUIREMENT_REQUIRED');
      if (
        dto.status === 'active' &&
        (!service.active ||
          service.approval_status !== 'product_approved' ||
          !dto.safety_reference?.trim())
      )
        throw new ConflictException(
          'CURRENT_APPROVED_SERVICE_AND_SAFETY_REFERENCE_REQUIRED',
        );
      for (const entryId of dto.required_entry_ids) {
        const cat = await m.getRepository(ProviderCatalogEntry).findOne({
          where: { entry_id: entryId },
        });
        if (
          !cat ||
          cat.provider_type !== dto.provider_type ||
          (dto.status === 'active' && cat.status !== 'active')
        )
          throw new BadRequestException('MATCHING_CURRENT_CATALOG_REQUIRED');
      }
      if (dto.intake_schema_id) {
        const [schema] = await m.query<
          Array<{
            active: boolean;
            domain: string;
            approval_status: string;
            validation_status: string;
          }>
        >(
          'SELECT active,domain,approval_status,validation_status FROM service_case.case_form_schemas WHERE form_schema_id=$1 FOR SHARE',
          [dto.intake_schema_id],
        );
        if (
          !schema ||
          schema.domain !== service.domain ||
          (dto.status === 'active' &&
            (!schema.active ||
              schema.approval_status !== 'product_approved' ||
              schema.validation_status !== 'validated'))
        )
          throw new BadRequestException('MATCHING_INTAKE_SCHEMA_REQUIRED');
      }
      const entry = await repo.save(
        repo.create({
          ...(current ?? {}),
          service_type_id: dto.service_type_id,
          provider_type: dto.provider_type,
          description: dto.description.trim(),
          required_entry_ids: dto.required_entry_ids,
          consultation_mode: dto.consultation_mode.trim(),
          duration_minutes: dto.duration_minutes ?? null,
          prerequisites: dto.prerequisites,
          intake_schema_id: dto.intake_schema_id ?? null,
          safety_reference: dto.safety_reference?.trim() ?? null,
          source_reference: dto.source_reference.trim(),
          status: dto.status,
          version: (current?.version ?? 0) + 1,
        }),
      );
      await m.getRepository(ProviderReferenceRevision).save({
        reference_kind: 'requirement',
        reference_id: entry.requirement_id,
        version: entry.version,
        snapshot: JSON.parse(JSON.stringify(entry)) as Record<string, unknown>,
        changed_by: u.user_id,
        reason: dto.reason.trim(),
        created_at: new Date(),
      });
      await this.audit.log({
        entityType: 'provider_requirement',
        entityId: entry.requirement_id,
        userId: u.user_id,
        action: 'provider.requirement_saved',
        entityManager: m,
        payload: { version: entry.version, status: entry.status },
      });
      return entry;
    });
  }
  async authorizations(actor: AuthenticatedUser, applicationId: string) {
    return this.staff(actor, 'provider.authorization.manage', async (m) => {
      const a = await m
        .getRepository(ProviderApplication)
        .findOneBy({ application_id: applicationId });
      if (!a) throw new NotFoundException('APPLICATION_NOT_FOUND');
      const items = await m.getRepository(ProviderServiceAuthorization).find({
        where: { application_id: applicationId },
        order: { service_type_id: 'ASC' },
        take: 200,
      });
      const history = await m.query<Array<Record<string, unknown>>>(
        'SELECT * FROM user_profiles.provider_authorization_revisions WHERE application_id=$1 ORDER BY created_at DESC,revision_id DESC LIMIT 200',
        [applicationId],
      );
      return { items, history };
    });
  }
  async saveAuthorization(
    actor: AuthenticatedUser,
    applicationId: string,
    dto: SaveProviderAuthorizationDto,
  ) {
    return this.staff(actor, 'provider.authorization.manage', async (m, u) => {
      const row = await m
        .getRepository(ProviderApplication)
        .findOneBy({ application_id: applicationId });
      if (!row) throw new NotFoundException('APPLICATION_NOT_FOUND');
      if (row.user_id === u.user_id)
        throw new ForbiddenException('SELF_AUTHORIZATION_FORBIDDEN');
      await m.query(
        'SELECT pg_advisory_xact_lock(user_profiles.provider_authority_lock_key($1))',
        [row.user_id],
      );
      await m.query(
        'SELECT pg_advisory_xact_lock_shared(user_profiles.provider_service_req_lock_key($1))',
        [dto.service_type_id],
      );
      const a = await m
        .getRepository(ProviderApplication)
        .findOneBy({ application_id: applicationId });
      if (!a) throw new NotFoundException('APPLICATION_NOT_FOUND');
      const req = await m.getRepository(ProviderServiceRequirement).findOne({
        where: { service_type_id: dto.service_type_id },
      });
      if (!req) throw new BadRequestException('SERVICE_REQUIREMENT_NOT_FOUND');
      const repo = m.getRepository(ProviderServiceAuthorization);
      const current = await repo.findOne({
        where: { user_id: a.user_id, service_type_id: dto.service_type_id },
        lock: { mode: 'pessimistic_write' },
      });
      if ((current?.version ?? 0) !== dto.expected_version)
        throw new ConflictException('AUTHORIZATION_VERSION_CONFLICT');
      if (dto.reason.trim().length < 3)
        throw new BadRequestException('AUTHORIZATION_REASON_REQUIRED');
      if (!current && dto.status !== 'authorized')
        throw new ConflictException('EXISTING_AUTHORIZATION_REQUIRED');
      let expiry: Date | null = current?.expires_at ?? null;
      if (dto.status === 'authorized') {
        if (current?.status === 'revoked')
          throw new ConflictException(
            'REVOKED_AUTHORIZATION_REQUIRES_NEW_GOVERNANCE_REVIEW',
          );
        const eligible = await currentProviderAuthorityWithin(
          m,
          a.user_id,
          null,
        );
        if (
          !eligible ||
          req.status !== 'active' ||
          req.version !== dto.requirement_version ||
          req.provider_type !== a.provider_type
        )
          throw new ConflictException(
            'CURRENT_PROVIDER_AND_REQUIREMENT_REQUIRED',
          );
        const [service] = await m.query<
          Array<{ active: boolean; approval_status: string; domain: string }>
        >(
          'SELECT active,approval_status,domain FROM service_case.service_types WHERE service_type_id=$1',
          [dto.service_type_id],
        );
        if (!service?.active || service.approval_status !== 'product_approved')
          throw new ConflictException('CURRENT_APPROVED_SERVICE_REQUIRED');
        const claims = await m.getRepository(ProviderClaim).find({
          where: { user_id: a.user_id, revision: a.approved_revision! },
        });
        const selected = claims.filter((c) =>
          dto.claim_ids.includes(c.claim_id),
        );
        if (
          !selected.length ||
          selected.length !== dto.claim_ids.length ||
          selected.some(
            (c) =>
              c.status !== 'verified' ||
              !c.valid_from ||
              c.valid_from.getTime() > Date.now() ||
              (c.expires_at && c.expires_at.getTime() <= Date.now()),
          )
        )
          throw new BadRequestException('CURRENT_VERIFIED_CLAIMS_REQUIRED');
        if (
          ['identity', 'credential'].some(
            (d) => !selected.some((c) => c.dimension === d),
          )
        )
          throw new BadRequestException(
            'IDENTITY_AND_CREDENTIAL_LINKS_REQUIRED',
          );
        for (const eid of req.required_entry_ids) {
          const claim = selected.find((c) => c.catalog_entry_id === eid);
          const cat = await m.getRepository(ProviderCatalogEntry).findOne({
            where: { entry_id: eid },
          });
          if (
            !claim ||
            !cat ||
            cat.status !== 'active' ||
            cat.version !== claim.catalog_version
          )
            throw new ConflictException(
              'REQUIRED_CURRENT_QUALIFICATION_MISSING',
            );
        }
        const knownEnds = selected.flatMap((c) =>
          c.expires_at ? [c.expires_at.getTime()] : [],
        );
        const expires = dto.expires_at
          ? new Date(dto.expires_at).getTime()
          : knownEnds.length
            ? Math.min(...knownEnds)
            : null;
        if (
          expires !== null &&
          (!Number.isFinite(expires) ||
            expires <= Date.now() ||
            knownEnds.some((end) => expires > end))
        )
          throw new BadRequestException(
            'AUTHORIZATION_CANNOT_OUTLIVE_KNOWN_EVIDENCE',
          );
        expiry = expires === null ? null : new Date(expires);
      }
      const saved = await repo.save(
        repo.create({
          ...(current ?? {}),
          user_id: a.user_id,
          application_id: a.application_id,
          service_type_id: dto.service_type_id,
          requirement_version:
            dto.status === 'authorized'
              ? req.version
              : current!.requirement_version,
          claim_ids:
            dto.status === 'authorized' ? dto.claim_ids : current!.claim_ids,
          status: dto.status,
          expires_at:
            dto.status === 'authorized' ? expiry : current!.expires_at,
          approved_by: u.user_id,
          reason: dto.reason.trim(),
          version: (current?.version ?? 0) + 1,
        }),
      );
      await m.query(
        'INSERT INTO user_profiles.provider_authorization_revisions(authorization_id,application_id,version,snapshot,changed_by,reason) VALUES($1,$2,$3,$4,$5,$6)',
        [
          saved.authorization_id,
          a.application_id,
          saved.version,
          JSON.stringify(saved),
          u.user_id,
          dto.reason.trim(),
        ],
      );
      await this.audit.log({
        entityType: 'provider_authorization',
        entityId: saved.authorization_id,
        userId: u.user_id,
        action: 'provider.authorization_saved',
        entityManager: m,
        payload: { status: saved.status, version: saved.version },
      });
      return saved;
    });
  }
  async activeCatalog(actor: AuthenticatedUser) {
    return this.owner(actor, async (m, u) => ({
      items: await m.query<Array<Record<string, unknown>>>(
        `SELECT entry_id,kind,label_fa,label_en,provider_type,version,evidence_required,source_reference
           FROM user_profiles.provider_catalog
          WHERE status='active' AND provider_type=$1
          ORDER BY kind,label_fa,entry_id LIMIT 200`,
        [String(u.role)],
      ),
    }));
  }
  async catalogQueue(actor: AuthenticatedUser, page: number) {
    return this.staff(actor, 'provider.catalog.manage', async (m) => {
      const p = Number.isInteger(page) && page > 0 ? page : 1;
      const [items, total] = await m
        .getRepository(ProviderCatalogEntry)
        .findAndCount({
          order: { updated_at: 'DESC', entry_id: 'ASC' },
          skip: (p - 1) * 50,
          take: 50,
        });
      return { items, total, page: p, limit: 50 };
    });
  }
  async catalogHistory(actor: AuthenticatedUser, id: string) {
    return this.staff(actor, 'provider.catalog.manage', async (m) => {
      const entry = await m
        .getRepository(ProviderCatalogEntry)
        .findOneBy({ entry_id: id });
      if (!entry) throw new NotFoundException('CATALOG_ENTRY_NOT_FOUND');
      const history = await m.getRepository(ProviderReferenceRevision).find({
        where: { reference_kind: 'catalog', reference_id: id },
        order: { version: 'DESC' },
        take: 200,
      });
      return { entry, history };
    });
  }
  async saveCatalog(
    actor: AuthenticatedUser,
    dto: SaveProviderCatalogDto,
    id?: string,
  ) {
    return this.staff(actor, 'provider.catalog.manage', async (m) => {
      if (!['draft', 'inactive', 'active'].includes(dto.status))
        throw new BadRequestException('INVALID_CATALOG_STATUS');
      // Administration volume is low. Serialize hierarchy/key changes so a
      // concurrent edit cannot form a cycle or race duplicate key creation.
      await m.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('yara:provider-catalog',0))",
      );
      const repo = m.getRepository(ProviderCatalogEntry);
      let entry = id
        ? await repo.findOne({
            where: { entry_id: id },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      if (id && !entry) throw new NotFoundException('CATALOG_ENTRY_NOT_FOUND');
      if (
        (entry && entry.version !== dto.expected_version) ||
        (!entry && dto.expected_version !== 0)
      )
        throw new ConflictException('CATALOG_VERSION_CONFLICT');
      if (
        entry &&
        (entry.kind !== dto.kind ||
          entry.key !== dto.key ||
          entry.provider_type !== dto.provider_type)
      )
        throw new ConflictException('CATALOG_IDENTITY_IMMUTABLE');
      if (!entry && (await repo.findOneBy({ kind: dto.kind, key: dto.key })))
        throw new ConflictException('CATALOG_KEY_EXISTS');
      if (
        !dto.label_fa.trim() ||
        !dto.source_reference.trim() ||
        dto.reason.trim().length < 3
      )
        throw new BadRequestException('CATALOG_SOURCE_LABEL_REASON_REQUIRED');
      if (dto.parent_id) {
        const parent = await repo.findOneBy({ entry_id: dto.parent_id });
        if (
          dto.kind !== 'subspecialty' ||
          !parent ||
          parent.kind !== 'specialty' ||
          parent.provider_type !== dto.provider_type ||
          parent.entry_id === id
        )
          throw new BadRequestException(
            'CATALOG_PARENT_MUST_BE_MATCHING_SPECIALTY',
          );
      } else if (dto.kind === 'subspecialty')
        throw new BadRequestException('SUBSPECIALTY_PARENT_REQUIRED');
      entry = repo.create({
        ...(entry ?? {}),
        kind: dto.kind,
        key: dto.key,
        provider_type: dto.provider_type,
        label_fa: dto.label_fa.trim(),
        label_en: dto.label_en.trim(),
        parent_id: dto.parent_id ?? null,
        evidence_required: dto.evidence_required,
        source_reference: dto.source_reference.trim(),
        status: dto.status,
        version: (entry?.version ?? 0) + 1,
        updated_at: new Date(),
      });
      const saved = await repo.save(entry);
      await m.getRepository(ProviderReferenceRevision).save({
        reference_kind: 'catalog',
        reference_id: saved.entry_id,
        version: saved.version,
        snapshot: JSON.parse(JSON.stringify(saved)) as Record<string, unknown>,
        changed_by: actor.user_id,
        reason: dto.reason.trim(),
        created_at: new Date(),
      });
      await this.audit.log({
        entityType: 'provider_catalog',
        entityId: saved.entry_id,
        userId: actor.user_id,
        action: 'provider.catalog_saved',
        entityManager: m,
        payload: { version: saved.version, status: saved.status },
      });
      return saved;
    });
  }
}
