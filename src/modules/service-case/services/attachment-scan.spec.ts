import { ConflictException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { AttachmentCryptoService } from './attachment-crypto.service';
import { CaseAttachmentService } from './attachment.service';
import {
  AttachmentScanService,
  assertScanTransition,
} from './attachment-scan.service';
import { FileSignatureService } from './file-signature.service';
import { CaseAccessPolicyService } from './access-policy.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { PolicyRegistryService } from './policy-registry.service';
import {
  MalwareScannerContractService,
  UnconfiguredMalwareScanner,
} from './malware-scanner.adapter';
import { StructuredLogService } from './structured-log.service';

const patient: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
};
const KEY = 'd'.repeat(64);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);

describe('Attachment quarantine lifecycle — real fail-closed scanner absence', () => {
  let previousKey: string | undefined;
  beforeAll(() => {
    previousKey = process.env.MEDICAL_DATA_KEY;
    process.env.MEDICAL_DATA_KEY = KEY;
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = previousKey;
  });

  it('has a valid, closed scan-state transition matrix', () => {
    expect(() => assertScanTransition('quarantined', 'scanning')).not.toThrow();
    expect(() => assertScanTransition('scanning', 'clean')).not.toThrow();
    expect(() => assertScanTransition('clean', 'scanning')).toThrow(
      ConflictException,
    );
    expect(() => assertScanTransition('rejected', 'clean')).toThrow(
      ConflictException,
    );
  });

  it('never releases a file without a real clean scanner result', async () => {
    const tempDir = await fs.mkdtemp(join(tmpdir(), 'yara-scan-'));
    try {
      const harness = createInMemoryHarness();
      harness.add('ServiceCase', {
        case_id: 'case-1',
        owner_user_id: patient.user_id,
        patient_user_id: patient.user_id,
        status: 'draft',
        payment_id: null,
        assigned_provider_user_id: null,
        conversation_id: null,
        access_expires_at: new Date(Date.now() + 72 * 60 * 60 * 1000),
      });
      harness.add('ServicePolicy', {
        domain: 'pharmacist_services',
        key: 'files',
        version: 1,
        active: true,
        config: {
          storage_dir: tempDir,
          max_bytes: 100000,
          max_files_per_case: 5,
          allowed_mime_types: ['image/png'],
          signed_url_ttl_seconds: 60,
        },
      });
      harness.add('ServicePolicy', {
        domain: 'pharmacist_services',
        key: 'scanner',
        version: 1,
        active: true,
        config: {
          policy_version: 'test-scanner-v1',
          max_attempts: 2,
          lease_seconds: 30,
          fail_closed: true,
        },
      });
      const audit = {
        log: jest.fn().mockResolvedValue(undefined),
      } as unknown as AuditService;
      const rls = {
        applyActor: jest.fn().mockResolvedValue(undefined),
        withService: (
          service: string,
          work: (manager: unknown) => Promise<unknown>,
        ) => {
          void service;
          return work(harness.manager);
        },
        withAdmin: (
          actor: unknown,
          work: (manager: unknown) => Promise<unknown>,
        ) => {
          void actor;
          return work(harness.manager);
        },
      } as unknown as RlsContextService;
      const policies = new PolicyRegistryService();
      const metrics = new OperationalMetricsService(rls);
      const scans = new AttachmentScanService(
        new UnconfiguredMalwareScanner(),
        rls,
        audit,
        policies,
        metrics,
        new MalwareScannerContractService(),
        new StructuredLogService(),
      );
      const attachments = new CaseAttachmentService(
        harness.dataSource,
        new FileSignatureService(),
        new CaseAccessPolicyService(),
        audit,
        rls,
        scans,
        metrics,
        new AttachmentCryptoService(new EncryptionService()),
      );
      const first = await attachments.upload('case-1', patient, {
        declaredMimeType: 'image/png',
        fileName: 'label.png',
        contentBase64: PNG.toString('base64'),
        idempotencyKey: 'scan-1',
      });
      expect(first.scan_state).toBe('quarantined');
      await expect(
        attachments.signedUrl('case-1', first.attachment_id, patient),
      ).rejects.toThrow('ATTACHMENT_NOT_CLEAN');
      await scans.runPending();
      const row = harness.repository('CaseAttachment')[0];
      expect(row.scan_state).toBe('scan_failed');
      expect(row.scan_last_error_code).toBe('MALWARE_SCANNER_NOT_CONFIGURED');
      await expect(
        attachments.signedUrl('case-1', first.attachment_id, patient),
      ).rejects.toThrow('ATTACHMENT_NOT_CLEAN');
      expect(harness.repository('AttachmentScanJob')).toHaveLength(1);
      expect(harness.repository('AttachmentScanJob')[0].status).toBe('pending');
      expect(
        harness.repository('AttachmentScanEvent').map((e) => e.to_state),
      ).toEqual(['quarantined', 'scanning', 'scan_failed']);
      const replay = await attachments.upload('case-1', patient, {
        declaredMimeType: 'image/png',
        fileName: 'label.png',
        contentBase64: PNG.toString('base64'),
        idempotencyKey: 'scan-1',
      });
      expect(replay.attachment_id).toBe(first.attachment_id);
      expect(harness.repository('AttachmentScanJob')).toHaveLength(1);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
