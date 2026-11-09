import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  ATTACHMENT_SCAN_STATES,
  AttachmentScanEvent,
  AttachmentScanJob,
  type AttachmentScanState,
} from '../entities/hardening.entity';
import { CaseAttachment } from '../entities/service-case.entity';
import {
  MALWARE_SCANNER,
  MalwareScannerContractService,
  type MalwareScanResult,
  type MalwareScannerAdapter,
} from './malware-scanner.adapter';
import { StructuredLogService } from './structured-log.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { PolicyRegistryService } from './policy-registry.service';
import {
  isUniqueViolation,
  requiredPositiveInt,
  requiredString,
  safeMetadata,
  scopedKey,
} from './helpers';

const TRANSITIONS: Record<AttachmentScanState, readonly AttachmentScanState[]> =
  {
    uploaded: ['quarantined', 'rejected'],
    quarantined: ['scanning', 'scan_failed', 'rejected'],
    scanning: ['clean', 'rejected', 'scan_failed', 'quarantined'],
    clean: ['rejected'],
    rejected: [],
    scan_failed: ['quarantined', 'scanning', 'rejected'],
  };

export function assertScanTransition(
  from: AttachmentScanState,
  to: AttachmentScanState,
): void {
  if (
    !ATTACHMENT_SCAN_STATES.includes(from) ||
    !ATTACHMENT_SCAN_STATES.includes(to)
  ) {
    throw new ConflictException('INVALID_ATTACHMENT_SCAN_STATE');
  }
  if (!TRANSITIONS[from].includes(to)) {
    throw new ConflictException(`INVALID_SCAN_TRANSITION: ${from} -> ${to}`);
  }
}

/**
 * Attachment quarantine lifecycle + scanner worker. The production scanner is
 * unconfigured; a file NEVER becomes downloadable without a real clean result.
 * Missing scanner, timeout, invalid result and errors all fail closed.
 */
@Injectable()
export class AttachmentScanService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(AttachmentScanService.name),
  );

  constructor(
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScannerAdapter,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly policies: PolicyRegistryService,
    private readonly metrics: OperationalMetricsService,
    private readonly scannerContract: MalwareScannerContractService,
    private readonly logs: StructuredLogService,
  ) {}

  private async transition(
    manager: EntityManager,
    attachment: CaseAttachment,
    to: AttachmentScanState,
    actor: AuthenticatedUser,
    details: {
      scannerName?: string | null;
      resultCode?: string | null;
      digest?: string | null;
      errorCode?: string | null;
      policyVersion?: string | null;
      metadata?: Record<string, unknown>;
    } = {},
  ): Promise<void> {
    const from = attachment.scan_state as AttachmentScanState;
    assertScanTransition(from, to);
    const now = new Date();
    const repo = manager.getRepository(CaseAttachment);
    const patch: Partial<CaseAttachment> = {
      scan_state: to,
      scan_status: to,
      scanner_name: details.scannerName ?? attachment.scanner_name,
      scan_last_error_code: details.errorCode ?? null,
      scan_result_digest: details.digest ?? attachment.scan_result_digest,
      scan_policy_version:
        details.policyVersion ?? attachment.scan_policy_version,
    };
    if (to === 'quarantined' || to === 'uploaded') patch.quarantined_at = now;
    if (to === 'scanning') patch.scan_started_at = now;
    if (to === 'clean') {
      patch.scanned_at = now;
      patch.released_at = now;
    }
    if (to === 'rejected') {
      patch.scanned_at = now;
      patch.rejected_at = now;
    }
    if (to === 'scan_failed') patch.scanned_at = now;
    await repo.update({ attachment_id: attachment.attachment_id }, patch);
    Object.assign(attachment, patch);
    const events = manager.getRepository(AttachmentScanEvent);
    await events.save(
      events.create({
        case_id: attachment.case_id,
        attachment_id: attachment.attachment_id,
        from_state: from,
        to_state: to,
        scanner_name: details.scannerName ?? null,
        result_code: details.resultCode ?? null,
        actor_user_id: actor.user_id,
        metadata: safeMetadata(details.metadata ?? {}),
      }),
    );
    await this.audit.log({
      entityManager: manager,
      entityType: 'service_case_attachment_scan',
      entityId: attachment.attachment_id,
      action: `attachment.scan.${to}`,
      userId: actor.user_id,
      payload: safeMetadata({
        attachment_id: attachment.attachment_id,
        from_state: from,
        to_state: to,
        result_code: details.resultCode ?? null,
        error_code: details.errorCode ?? null,
      }),
    });
    if (to === 'clean')
      await this.metrics.increment(manager, 'attachment.clean');
    if (to === 'scan_failed')
      await this.metrics.increment(manager, 'attachment.scan_failed');
    if (to === 'rejected')
      await this.metrics.increment(manager, 'attachment.rejected');
    if (to === 'quarantined')
      await this.metrics.increment(manager, 'attachment.quarantined');
  }

  /** Called INSIDE the upload transaction. */
  async enqueue(
    manager: EntityManager,
    attachment: CaseAttachment,
    actor: AuthenticatedUser,
  ): Promise<AttachmentScanJob> {
    const policy = await this.policies.active(manager, 'scanner');
    const policyVersion = requiredString(policy.config, 'policy_version');
    const maxAttempts = requiredPositiveInt(policy.config, 'max_attempts');
    const dedupeKey = scopedKey([
      'scan',
      attachment.attachment_id,
      attachment.sha256,
      policyVersion,
    ]);
    const jobs = manager.getRepository(AttachmentScanJob);
    const existing = await jobs.findOne({ where: { dedupe_key: dedupeKey } });
    if (existing) return existing;
    const events = manager.getRepository(AttachmentScanEvent);
    await events.save(
      events.create({
        case_id: attachment.case_id,
        attachment_id: attachment.attachment_id,
        from_state: 'uploaded',
        to_state: 'quarantined',
        scanner_name: null,
        result_code: 'QUARANTINED_ON_UPLOAD',
        actor_user_id: actor.user_id,
        metadata: safeMetadata({ policy_version: policyVersion }),
      }),
    );
    attachment.scan_state = 'quarantined';
    attachment.scan_status = 'quarantined';
    attachment.scan_policy_version = policyVersion;
    attachment.quarantined_at = new Date();
    const row = jobs.create({
      case_id: attachment.case_id,
      attachment_id: attachment.attachment_id,
      status: 'pending',
      attempts: 0,
      max_attempts: maxAttempts,
      lease_expires_at: null,
      dedupe_key: dedupeKey,
      last_error_code: null,
    });
    try {
      const saved = await jobs.save(row);
      await this.metrics.increment(manager, 'attachment.quarantined');
      await this.metrics.increment(manager, 'attachment.scan_pending');
      return saved;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await jobs.findOne({ where: { dedupe_key: dedupeKey } });
      if (!winner)
        throw new ConflictException('SCAN_JOB_DEDUPLICATION_CONFLICT');
      return winner;
    }
  }

  @Cron(CRON_SCHEDULES.attachmentScan)
  async scanPending(): Promise<number> {
    return runGuardedCron(this.cronFailures, 'attachment-scan', 0, () =>
      this.runPending(),
    );
  }

  /** Atomic-claim-like batch; safe to repeat after crash. */
  async runPending(now = new Date()): Promise<number> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const policy = await this.policies.active(manager, 'scanner');
      const maxAttempts = requiredPositiveInt(policy.config, 'max_attempts');
      const leaseSeconds = requiredPositiveInt(policy.config, 'lease_seconds');
      const policyVersion = requiredString(policy.config, 'policy_version');
      const jobs = manager.getRepository(AttachmentScanJob);
      const attachments = manager.getRepository(CaseAttachment);
      const allJobs = (await jobs.find())
        .filter((job) => {
          const lease = job.lease_expires_at
            ? new Date(job.lease_expires_at).getTime() <= now.getTime()
            : true;
          return (
            (job.status === 'pending' || (job.status === 'claimed' && lease)) &&
            lease
          );
        })
        .sort(
          (a, b) =>
            (a.created_at?.getTime() ?? 0) - (b.created_at?.getTime() ?? 0),
        );
      let processed = 0;
      for (const job of allJobs.slice(0, 50)) {
        const attachment = await attachments.findOne({
          where: { attachment_id: job.attachment_id },
        });
        if (!attachment || attachment.deleted_at) {
          job.status = 'dead';
          job.last_error_code = 'ATTACHMENT_MISSING_OR_DELETED';
          await jobs.save(job);
          continue;
        }
        if (Number(job.attempts) >= maxAttempts) {
          job.status = 'dead';
          job.last_error_code = 'SCAN_MAX_ATTEMPTS';
          await jobs.save(job);
          if (
            (attachment.scan_state as AttachmentScanState) !== 'scan_failed'
          ) {
            await this.transition(
              manager,
              attachment,
              'scan_failed',
              {
                user_id: attachment.owner_user_id,
                sub: attachment.owner_user_id,
                role: 'patient',
              } as AuthenticatedUser,
              {
                errorCode: 'SCAN_MAX_ATTEMPTS',
                policyVersion,
              },
            );
          }
          await this.metrics.increment(manager, 'outbox.dead_letter');
          continue;
        }
        job.status = 'claimed';
        job.attempts = Number(job.attempts) + 1;
        job.lease_expires_at = new Date(now.getTime() + leaseSeconds * 1000);
        await jobs.save(job);
        await this.transition(
          manager,
          attachment,
          'scanning',
          {
            user_id: attachment.owner_user_id,
            sub: attachment.owner_user_id,
            role: 'patient',
          } as AuthenticatedUser,
          { scannerName: this.scanner.name, policyVersion },
        );
        let raw: unknown;
        try {
          raw = await this.scanner.scan({
            attachmentId: attachment.attachment_id,
            caseId: attachment.case_id,
            storageKey: attachment.storage_key,
            sha256: attachment.sha256,
            mimeType: attachment.detected_mime_type,
            sizeBytes: attachment.size_bytes,
            policyVersion,
          });
        } catch {
          raw = { status: 'unavailable', resultCode: 'SCANNER_UNAVAILABLE' };
        }
        const result: MalwareScanResult = this.scannerContract.validate(raw);
        this.logs.log({
          event: 'attachment.scan.result',
          worker: 'attachment-scanner',
          case_id: attachment.case_id,
          status: result.status,
          result_code: result.resultCode,
        });
        if (result.status === 'clean') this.scannerContract.assertClean(result);
        const actor = {
          user_id: attachment.owner_user_id,
          sub: attachment.owner_user_id,
          role: 'patient',
        } as AuthenticatedUser;
        if (result.status === 'clean') {
          await this.transition(manager, attachment, 'clean', actor, {
            scannerName: this.scanner.name,
            resultCode: result.resultCode,
            digest: result.digest,
            policyVersion,
          });
          job.status = 'clean';
          job.last_error_code = null;
        } else if (result.status === 'infected') {
          await this.transition(manager, attachment, 'rejected', actor, {
            scannerName: this.scanner.name,
            resultCode: result.resultCode,
            digest: result.digest,
            policyVersion,
          });
          job.status = 'rejected';
          job.last_error_code = result.resultCode;
        } else {
          await this.transition(manager, attachment, 'scan_failed', actor, {
            scannerName: this.scanner.name,
            resultCode: result.resultCode,
            errorCode: result.resultCode,
            policyVersion,
          });
          job.status = 'pending';
          job.lease_expires_at = new Date(now.getTime() + leaseSeconds * 1000);
          job.last_error_code = result.resultCode;
        }
        await jobs.save(job);
        processed += 1;
      }
      return processed;
    });
  }
}
