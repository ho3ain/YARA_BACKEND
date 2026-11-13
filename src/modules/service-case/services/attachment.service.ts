import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { isAbsolute, join, resolve, sep } from 'path';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { AttachmentCryptoService } from './attachment-crypto.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase, CaseAttachment } from '../entities/service-case.entity';
import { ServicePolicy } from '../entities/service-catalog.entity';
import { CaseAccessPolicyService } from './access-policy.service';
import { FileSignatureService } from './file-signature.service';
import { AttachmentScanService } from './attachment-scan.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { assertCommerceMedicalFileAccess } from '../../consultation-commerce/services/medical-file.service';
import { DEFAULT_ALLOWED_MEDICAL_MIMES } from '../../consultation-commerce/constants';
import {
  isUniqueViolation,
  requiredPositiveInt,
  requiredString,
  safeMetadata,
  scopedKey,
} from './helpers';

interface FilePolicy {
  maxBytes: number;
  maxFiles: number;
  allowedMimeTypes: string[];
  storageDir: string;
  tokenTtlSeconds: number;
}

export interface AttachmentDownload {
  bytes: Buffer;
  mimeType: string;
}

/**
 * Private, encrypted medical attachments. There is no public/permanent URL:
 * every download requires (1) authentication, (2) case-level authorization,
 * and (3) a short-lived HMAC token bound to that user, case and attachment.
 */
@Injectable()
export class CaseAttachmentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly signatures: FileSignatureService,
    private readonly access: CaseAccessPolicyService,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
    private readonly scans: AttachmentScanService,
    private readonly metrics: OperationalMetricsService,
    private readonly crypto: AttachmentCryptoService,
  ) {}

  private async filePolicy(manager: EntityManager): Promise<FilePolicy> {
    const row = await manager.getRepository(ServicePolicy).findOne({
      where: {
        domain: 'pharmacist_services',
        key: 'files',
        active: true,
      },
    });
    if (!row) {
      throw new ServiceUnavailableException('FILE_POLICY_NOT_CONFIGURED');
    }
    const allowed = row.config.allowed_mime_types;
    if (
      !Array.isArray(allowed) ||
      !allowed.length ||
      !allowed.every((item) => typeof item === 'string')
    ) {
      throw new ServiceUnavailableException('FILE_POLICY_NOT_CONFIGURED');
    }
    const storageDir = requiredString(row.config, 'storage_dir');
    const resolved = resolve(storageDir);
    if (!isAbsolute(resolved) || resolved.split(sep).includes('..')) {
      throw new ServiceUnavailableException('FILE_STORAGE_PATH_INVALID');
    }
    return {
      maxBytes: requiredPositiveInt(row.config, 'max_bytes'),
      maxFiles: requiredPositiveInt(row.config, 'max_files_per_case'),
      allowedMimeTypes: allowed,
      storageDir: resolved,
      tokenTtlSeconds: requiredPositiveInt(
        row.config,
        'signed_url_ttl_seconds',
      ),
    };
  }

  private async authorize(
    manager: EntityManager,
    caseId: string,
    actor: AuthenticatedUser,
    operation: 'upload' | 'download',
  ): Promise<ServiceCase> {
    const serviceCase = await manager
      .getRepository(ServiceCase)
      .findOne({ where: { case_id: caseId } });
    if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
    const decision = this.access.decide(actor, serviceCase, operation);
    if (!decision.allowed) throw new ForbiddenException(decision.reason);
    await this.access.requireClinicalAccess(
      manager,
      actor,
      serviceCase,
      'attachments',
    );
    if (operation === 'download') {
      const commerce = assertCommerceMedicalFileAccess({
        actor,
        serviceCase,
        operation: 'download',
        allowedMimeTypes: DEFAULT_ALLOWED_MEDICAL_MIMES,
        downloadDirectDisabled: true,
        accessExpiresAt: serviceCase.access_expires_at,
      });
      if (!commerce.allowed) {
        await this.metrics.increment(manager, 'attachment.download_denied');
        throw new ForbiddenException(commerce.reason);
      }
    }
    return serviceCase;
  }

  async upload(
    caseId: string,
    actor: AuthenticatedUser,
    input: {
      declaredMimeType: string;
      fileName: string;
      contentBase64: string;
      idempotencyKey?: string;
      intakeSessionId?: string;
      questionId?: string;
      documentType?: string;
    },
  ): Promise<CaseAttachment> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const policy = await this.filePolicy(manager);
      const serviceCase = await this.authorize(
        manager,
        caseId,
        actor,
        'upload',
      );
      if (input.intakeSessionId) {
        const linked = await manager.query<
          Array<{
            session_id: string;
            owner_user_id: string;
            case_id: string | null;
          }>
        >(
          `SELECT session_id, owner_user_id, case_id FROM intake.intake_sessions WHERE session_id = $1`,
          [input.intakeSessionId],
        );
        if (!linked.length) {
          throw new NotFoundException('INTAKE_SESSION_NOT_FOUND');
        }
        if (linked[0].owner_user_id !== serviceCase.owner_user_id) {
          throw new ForbiddenException('INTAKE_SESSION_ACCESS_DENIED');
        }
        if (linked[0].case_id && linked[0].case_id !== caseId) {
          throw new BadRequestException('INTAKE_SESSION_CASE_MISMATCH');
        }
      }
      const repo = manager.getRepository(CaseAttachment);
      const dedupeKey = input.idempotencyKey
        ? scopedKey([caseId, actor.user_id, 'attachment', input.idempotencyKey])
        : null;
      if (dedupeKey) {
        const replay = await repo.findOne({
          where: { case_id: caseId, dedupe_key: dedupeKey },
        });
        if (replay) return replay;
      }
      const current = (await repo.find({ where: { case_id: caseId } })).filter(
        (row) => row.deleted_at === null && row.archived_at === null,
      );
      if (current.length >= policy.maxFiles) {
        throw new BadRequestException('ATTACHMENT_COUNT_LIMIT');
      }
      const detected = this.signatures.detect(
        input.contentBase64,
        input.declaredMimeType,
        {
          maxBytes: policy.maxBytes,
          allowedMimeTypes: policy.allowedMimeTypes,
        },
      );
      // A random server-owned key: the client filename never touches the path.
      if (input.fileName.includes('/') || input.fileName.includes('\\')) {
        // The name is metadata only; rejecting separators prevents confusion.
        throw new BadRequestException('INVALID_FILE_NAME');
      }
      const storageKey = randomUUID().replace(/-/g, '');
      await fs.mkdir(policy.storageDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        join(policy.storageDir, storageKey),
        this.crypto.encryptFile(detected.bytes),
        { mode: 0o600, flag: 'wx' },
      );
      let row: CaseAttachment;
      try {
        row = await repo.save(
          repo.create({
            case_id: caseId,
            message_id: null,
            owner_user_id: actor.user_id,
            storage_key: storageKey,
            detected_mime_type: detected.mimeType,
            declared_mime_type: input.declaredMimeType,
            size_bytes: detected.bytes.length,
            sha256: detected.sha256,
            dedupe_key: dedupeKey,
            intake_session_id: input.intakeSessionId ?? null,
            question_id: input.questionId ?? null,
            document_type: input.documentType ?? null,
            archived_at: null,
            scan_status: 'quarantined',
            scan_state: 'quarantined',
            scan_attempts: 0,
            crypto_version: 2,
            scan_last_error_code: null,
            scan_started_at: null,
            scanned_at: null,
            scanner_name: null,
            quarantined_at: new Date(),
            released_at: null,
            rejected_at: null,
            scan_policy_version: null,
            scan_result_digest: null,
            deleted_at: null,
          }),
        );
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = dedupeKey
          ? await repo.findOne({
              where: { case_id: caseId, dedupe_key: dedupeKey },
            })
          : null;
        if (!winner) throw error;
        return winner;
      }
      await this.scans.enqueue(manager, row, actor);
      await this.metrics.increment(manager, 'attachment.uploaded');
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_attachment',
        entityId: row.attachment_id,
        action: 'attachment.uploaded',
        userId: actor.user_id,
        payload: safeMetadata({
          case_id: caseId,
          attachment_id: row.attachment_id,
          mime_type: detected.mimeType,
          size_bytes: detected.bytes.length,
          case_number: serviceCase.case_number,
          intake_session_id: input.intakeSessionId ?? null,
          question_id: input.questionId ?? null,
          document_type: input.documentType ?? null,
        }),
      });
      return row;
    });
  }

  async listForCase(
    caseId: string,
    actor: AuthenticatedUser,
  ): Promise<CaseAttachment[]> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      await this.authorize(manager, caseId, actor, 'download');
      const rows = await manager.getRepository(CaseAttachment).find({
        where: { case_id: caseId },
        order: { created_at: 'DESC' },
      });
      return rows.filter(
        (r) => r.deleted_at === null && r.archived_at === null,
      );
    });
  }

  /** Returns a short-lived, user-bound RELATIVE URL — never a public URL. */
  async signedUrl(
    caseId: string,
    attachmentId: string,
    actor: AuthenticatedUser,
  ): Promise<{ url: string; expires_at: string }> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const policy = await this.filePolicy(manager);
      await this.authorize(manager, caseId, actor, 'download');
      const attachment = await manager.getRepository(CaseAttachment).findOne({
        where: {
          attachment_id: attachmentId,
          case_id: caseId,
        },
      });
      if (
        !attachment ||
        Boolean(attachment.deleted_at) ||
        Boolean(attachment.archived_at)
      ) {
        throw new NotFoundException('ATTACHMENT_NOT_FOUND');
      }
      if (attachment.scan_state !== 'clean') {
        await this.metrics.increment(manager, 'attachment.download_denied');
        throw new ForbiddenException('ATTACHMENT_NOT_CLEAN');
      }
      const expiresAt = Date.now() + policy.tokenTtlSeconds * 1000;
      const token = this.crypto.signToken({
        attachmentId,
        caseId,
        userId: actor.user_id,
        expiresAt,
        nonce: randomUUID(),
      });
      return {
        url: `/service-cases/${caseId}/attachments/${attachmentId}/content?token=${encodeURIComponent(token)}&expires=${expiresAt}`,
        expires_at: new Date(expiresAt).toISOString(),
      };
    });
  }

  async download(
    caseId: string,
    attachmentId: string,
    actor: AuthenticatedUser,
    token: string,
  ): Promise<AttachmentDownload> {
    return this.dataSource.transaction(async (manager) => {
      await this.rls.applyActor(manager, actor.user_id);
      const payload = this.crypto.verifyToken(token);
      if (
        payload.attachmentId !== attachmentId ||
        payload.caseId !== caseId ||
        payload.userId !== actor.user_id
      ) {
        throw new ForbiddenException('ATTACHMENT_TOKEN_SCOPE_MISMATCH');
      }
      const policy = await this.filePolicy(manager);
      await this.authorize(manager, caseId, actor, 'download');
      const attachment = await manager.getRepository(CaseAttachment).findOne({
        where: { attachment_id: attachmentId, case_id: caseId },
      });
      if (
        !attachment ||
        Boolean(attachment.deleted_at) ||
        Boolean(attachment.archived_at)
      ) {
        throw new NotFoundException('ATTACHMENT_NOT_FOUND');
      }
      if (attachment.scan_state !== 'clean') {
        await this.metrics.increment(manager, 'attachment.download_denied');
        throw new ForbiddenException('ATTACHMENT_NOT_CLEAN');
      }
      const storageKey = attachment.storage_key;
      // Defense in depth against path traversal even for a forged DB row.
      if (!/^[a-f0-9]{32}$/.test(storageKey)) {
        throw new ForbiddenException('ATTACHMENT_STORAGE_KEY_INVALID');
      }
      const encrypted = await fs.readFile(join(policy.storageDir, storageKey));
      const bytes = this.crypto.decryptFile(encrypted.toString('utf8'));
      await this.audit.log({
        entityManager: manager,
        entityType: 'service_case_attachment',
        entityId: attachmentId,
        action: 'attachment.accessed',
        userId: actor.user_id,
        result: 'allowed',
        payload: safeMetadata({
          case_id: caseId,
          attachment_id: attachmentId,
        }),
      });
      return { bytes, mimeType: attachment.detected_mime_type };
    });
  }

  /**
   * Canonical attachment signed-URL minting for a Phase 2 DataSharingGrant-authorized
   * consultation download (`ATTACHMENTS` / `LAB_RESULTS`). Caller MUST already
   * verify assigned provider, service authority, grant validity, and time range;
   * this method strictly enforces non-deleted, non-archived, and `scan_state === 'clean'`.
   */
  async issueGrantScopedSignedUrl(
    manager: EntityManager,
    caseId: string,
    attachmentId: string,
    actor: AuthenticatedUser,
    timeRange?: { from?: Date | null; to?: Date | null },
  ): Promise<{ url: string; expires_at: string; attachment: CaseAttachment }> {
    const policy = await this.filePolicy(manager);
    const attachment = await manager.getRepository(CaseAttachment).findOne({
      where: { attachment_id: attachmentId, case_id: caseId },
    });
    if (
      !attachment ||
      Boolean(attachment.deleted_at) ||
      Boolean(attachment.archived_at)
    ) {
      throw new NotFoundException('ATTACHMENT_NOT_FOUND');
    }
    if (
      (timeRange?.from && attachment.created_at < timeRange.from) ||
      (timeRange?.to && attachment.created_at > timeRange.to)
    ) {
      await this.metrics.increment(manager, 'attachment.download_denied');
      throw new ForbiddenException('ATTACHMENT_OUTSIDE_GRANT_TIME_RANGE');
    }
    if (attachment.scan_state !== 'clean') {
      await this.metrics.increment(manager, 'attachment.download_denied');
      throw new ForbiddenException('ATTACHMENT_NOT_CLEAN');
    }
    const expiresAt = Date.now() + policy.tokenTtlSeconds * 1000;
    const token = this.crypto.signToken({
      attachmentId,
      caseId,
      userId: actor.user_id,
      expiresAt,
      nonce: randomUUID(),
    });
    return {
      url: `/service-cases/${caseId}/data-sharing/shared/attachments/${attachmentId}/content?token=${encodeURIComponent(token)}&expires=${expiresAt}`,
      expires_at: new Date(expiresAt).toISOString(),
      attachment,
    };
  }

  async downloadGrantScopedAttachment(
    manager: EntityManager,
    caseId: string,
    attachmentId: string,
    actor: AuthenticatedUser,
    token: string,
    timeRange?: { from?: Date | null; to?: Date | null },
  ): Promise<AttachmentDownload> {
    const payload = this.crypto.verifyToken(token);
    if (
      payload.attachmentId !== attachmentId ||
      payload.caseId !== caseId ||
      payload.userId !== actor.user_id
    ) {
      throw new ForbiddenException('ATTACHMENT_TOKEN_SCOPE_MISMATCH');
    }
    const policy = await this.filePolicy(manager);
    const attachment = await manager.getRepository(CaseAttachment).findOne({
      where: { attachment_id: attachmentId, case_id: caseId },
    });
    if (
      !attachment ||
      Boolean(attachment.deleted_at) ||
      Boolean(attachment.archived_at)
    ) {
      throw new NotFoundException('ATTACHMENT_NOT_FOUND');
    }
    if (
      (timeRange?.from && attachment.created_at < timeRange.from) ||
      (timeRange?.to && attachment.created_at > timeRange.to)
    ) {
      await this.metrics.increment(manager, 'attachment.download_denied');
      throw new ForbiddenException('ATTACHMENT_OUTSIDE_GRANT_TIME_RANGE');
    }
    if (attachment.scan_state !== 'clean') {
      await this.metrics.increment(manager, 'attachment.download_denied');
      throw new ForbiddenException('ATTACHMENT_NOT_CLEAN');
    }
    const storageKey = attachment.storage_key;
    if (!/^[a-f0-9]{32}$/.test(storageKey)) {
      throw new ForbiddenException('ATTACHMENT_STORAGE_KEY_INVALID');
    }
    const encrypted = await fs.readFile(join(policy.storageDir, storageKey));
    const bytes = this.crypto.decryptFile(encrypted.toString('utf8'));
    await this.audit.log({
      entityManager: manager,
      entityType: 'service_case_attachment',
      entityId: attachmentId,
      action: 'attachment.accessed',
      userId: actor.user_id,
      result: 'allowed',
      payload: safeMetadata({
        case_id: caseId,
        attachment_id: attachmentId,
        via: 'data_sharing_grant',
      }),
    });
    return { bytes, mimeType: attachment.detected_mime_type };
  }
}
