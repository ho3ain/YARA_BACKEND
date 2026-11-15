import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { createHash, randomUUID } from 'crypto';

import { assertCaseReadAccess, unwrapRow } from '../consultation.constants';
import { hmacSign, hmacVerify } from './hmac-signing';
import { AuditService } from '../../audit/services/audit.service';
import { ConsultationEventsService } from './consultation-events.service';

/**
 * Phase 5 — Attachment Service (§9).
 *
 * Fail-closed attachment handling:
 * - Private storage (no public URLs)
 * - Size and MIME limits
 * - Real content verification (magic bytes)
 * - Malware scanning with quarantine
 * - Only CLEAN files accessible
 * - Short-lived signed URLs
 * - Authorization before download/preview
 * - Audit for upload/preview/download/access
 *
 * If scanner is unavailable, files are NOT accessible.
 */
@Injectable()
export class AttachmentService {
  private readonly MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
  private readonly ALLOWED_MIME_TYPES = [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'application/pdf',
    'text/plain',
  ];
  private readonly SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly events: ConsultationEventsService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and the service context.
   * service_case.attachments is actor-scoped; the actor must be a case
   * participant. The service context is set for consistency with the
   * other Phase 5 services.
   */
  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, 'consultation-lifecycle-ops'],
      );
      return fn(manager);
    });
  }

  /**
   * Upload an attachment (metadata only — file stored in private storage).
   * File content verification and malware scanning happen asynchronously.
   */
  async upload(input: {
    caseId: string;
    ownerUserId: string;
    messageId?: string;
    fileName: string;
    declaredMimeType: string;
    sizeBytes: number;
    fileBuffer: Buffer;
    dedupeKey?: string;
  }): Promise<Record<string, unknown>> {
    // Validate size
    if (input.sizeBytes > this.MAX_FILE_SIZE) {
      throw new ConflictException('FILE_TOO_LARGE');
    }

    // Validate MIME type
    if (!this.ALLOWED_MIME_TYPES.includes(input.declaredMimeType)) {
      throw new ConflictException('MIME_TYPE_NOT_ALLOWED');
    }

    // Verify real content (magic bytes)
    const detectedMime = this.detectMimeType(input.fileBuffer);
    if (detectedMime !== input.declaredMimeType) {
      throw new ConflictException('MIME_TYPE_MISMATCH');
    }

    // Compute SHA-256
    const sha256 = createHash('sha256').update(input.fileBuffer).digest('hex');

    return this.withActor(input.ownerUserId, async (manager) => {
      // Verify case exists and owner is participant
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id, patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [input.caseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = caseRows[0];
      const isPatient = serviceCase.patient_user_id === input.ownerUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.ownerUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_CASE_PARTICIPANT');
      }

      // Check dedupe
      if (input.dedupeKey) {
        const existing = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM service_case.attachments
           WHERE case_id = $1 AND dedupe_key = $2 LIMIT 1`,
          [input.caseId, input.dedupeKey],
        );
        if (existing.length > 0) {
          return existing[0];
        }
      }

      // Generate storage key (no PHI in key)
      const storageKey = `attachments/${input.caseId}/${randomUUID()}`;

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO service_case.attachments
           (case_id, message_id, owner_user_id, storage_key,
            detected_mime_type, declared_mime_type, size_bytes,
            sha256, dedupe_key, scan_state, scan_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'quarantined', 'pending')
         RETURNING *`,
        [
          input.caseId,
          input.messageId ?? null,
          input.ownerUserId,
          storageKey,
          detectedMime,
          input.declaredMimeType,
          input.sizeBytes,
          sha256,
          input.dedupeKey ?? null,
        ],
      );

      const attachment = unwrapRow(rows);

      // Audit
      await this.audit.log({
        entityType: 'attachment',
        entityId: attachment.attachment_id as string,
        action: 'attachment.uploaded',
        userId: input.ownerUserId,
        payload: {
          case_id: input.caseId,
          mime_type: detectedMime,
          size_bytes: input.sizeBytes,
        },
        entityManager: manager,
      });

      // Event
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        await this.events.attachmentUploaded(manager, {
          caseId: input.caseId,
          recipientUserId: recipientId as string,
          attachmentId: attachment.attachment_id as string,
        });
      }

      return attachment;
    });
  }

  /**
   * Mark attachment as scanned (called by malware scanner worker).
   * Fail-closed: if scanner is unavailable, attachment remains quarantined.
   */
  async markScanned(input: {
    attachmentId: string;
    scanState: 'clean' | 'rejected' | 'scan_failed';
    scannerName?: string;
    errorCode?: string;
    /**
     * RLS actor for this internal (non-HTTP) operation: a participant of
     * the attachment's case (typically the uploader). The future scanner
     * worker passes the owner id.
     */
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.attachments
         WHERE attachment_id = $1 FOR UPDATE`,
        [input.attachmentId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('ATTACHMENT_NOT_FOUND');
      }

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.attachments
         SET scan_state = $2, scan_status = $3,
             scanner_name = $4, scan_last_error_code = $5,
             scanned_at = now()
         WHERE attachment_id = $1
         RETURNING *`,
        [
          input.attachmentId,
          input.scanState,
          input.scanState === 'clean' ? 'clean' : 'failed',
          input.scannerName ?? null,
          input.errorCode ?? null,
        ],
      );

      const attachment = unwrapRow(updated);

      // Event
      await this.events.attachmentScanned(manager, {
        caseId: attachment.case_id as string,
        recipientUserId: attachment.owner_user_id as string,
        attachmentId: input.attachmentId,
        scanState: input.scanState,
      });

      return attachment;
    });
  }

  /**
   * Generate a signed URL for download/preview.
   * Only CLEAN files are accessible. URL expires in 5 minutes.
   */
  async generateSignedUrl(input: {
    attachmentId: string;
    requesterUserId: string;
  }): Promise<{ url: string; expiresAt: Date }> {
    return this.withActor(input.requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.attachments
         WHERE attachment_id = $1`,
        [input.attachmentId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('ATTACHMENT_NOT_FOUND');
      }
      const attachment = unwrapRow(rows);

      // Fail-closed: only CLEAN files accessible
      if (attachment.scan_state !== 'clean') {
        throw new ConflictException('ATTACHMENT_NOT_CLEAN');
      }

      // Verify requester is participant
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [attachment.case_id],
      );
      const serviceCase = caseRows[0];
      const isPatient = serviceCase.patient_user_id === input.requesterUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.requesterUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_CASE_PARTICIPANT');
      }

      // Generate signed URL. The signature is HMAC-SHA256 with a server-side
      // secret — it cannot be forged from public values (ids, timestamps).
      // Byte delivery itself requires a storage provider (external
      // dependency); this URL resolves to the download endpoint which
      // validates signature, expiry, and clean scan state.
      const expiresAt = new Date(
        Date.now() + this.SIGNED_URL_TTL_SECONDS * 1000,
      );
      const signature = hmacSign(
        `${input.attachmentId}:${input.requesterUserId}:${expiresAt.getTime()}`,
      );
      const url = `/consultation/attachments/${input.attachmentId}/download?sig=${signature}&exp=${expiresAt.getTime()}`;

      // Update signed URL expiry
      await manager.query(
        `UPDATE service_case.attachments
         SET signed_url_expires_at = $2
         WHERE attachment_id = $1`,
        [input.attachmentId, expiresAt],
      );

      // Audit
      await this.audit.log({
        entityType: 'attachment',
        entityId: input.attachmentId,
        action: 'attachment.signed_url_generated',
        userId: input.requesterUserId,
        entityManager: manager,
      });

      return { url, expiresAt };
    });
  }

  /**
   * Download an attachment (with signed URL validation).
   */
  async download(input: {
    attachmentId: string;
    requesterUserId: string;
    signature: string;
    expiresAt: number;
  }): Promise<{ storageKey: string; mimeType: string }> {
    // (actor context applied below)
    // Validate HMAC signature (constant-time, server-side secret)
    const valid = hmacVerify(
      `${input.attachmentId}:${input.requesterUserId}:${input.expiresAt}`,
      input.signature,
    );
    if (!valid) {
      throw new ForbiddenException('INVALID_SIGNATURE');
    }

    // Validate expiry
    if (Date.now() > input.expiresAt) {
      throw new ConflictException('SIGNED_URL_EXPIRED');
    }

    return this.withActor(input.requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.attachments
         WHERE attachment_id = $1`,
        [input.attachmentId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('ATTACHMENT_NOT_FOUND');
      }
      const attachment = unwrapRow(rows);

      // Fail-closed: only CLEAN files accessible
      if (attachment.scan_state !== 'clean') {
        throw new ConflictException('ATTACHMENT_NOT_CLEAN');
      }

      // Audit
      await this.audit.log({
        entityType: 'attachment',
        entityId: input.attachmentId,
        action: 'attachment.downloaded',
        userId: input.requesterUserId,
        entityManager: manager,
      });

      // Event
      await this.events.attachmentDownloaded(manager, {
        caseId: attachment.case_id as string,
        recipientUserId: attachment.owner_user_id as string,
        attachmentId: input.attachmentId,
      });

      return {
        storageKey: attachment.storage_key as string,
        mimeType: attachment.detected_mime_type as string,
      };
    });
  }

  /**
   * List attachments for a case. Only participants (or admins) may list.
   */
  async listForCase(
    caseId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [caseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      assertCaseReadAccess(caseRows[0], requesterUserId, requesterRole);
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.attachments
         WHERE case_id = $1
         ORDER BY created_at DESC`,
        [caseId],
      );
      return rows;
    });
  }

  /**
   * Detect MIME type from magic bytes.
   */
  private detectMimeType(buffer: Buffer): string {
    if (buffer.length < 4) return 'application/octet-stream';

    // JPEG
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    // PNG
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return 'image/png';
    }
    // GIF
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
      return 'image/gif';
    }
    // PDF
    if (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46
    ) {
      return 'application/pdf';
    }
    // WebP
    if (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46
    ) {
      return 'image/webp';
    }

    // Plain text: all bytes printable ASCII / common whitespace.
    let isText = true;
    for (let i = 0; i < buffer.length; i++) {
      const b = buffer[i];
      if (!(
        b === 0x09 ||
        b === 0x0a ||
        b === 0x0d ||
        (b >= 0x20 && b <= 0x7e)
      )) {
        isText = false;
        break;
      }
    }
    if (isText) {
      return 'text/plain';
    }

    return 'application/octet-stream';
  }
}
