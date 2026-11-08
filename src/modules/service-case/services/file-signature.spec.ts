import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHmac } from 'crypto';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { AttachmentCryptoService } from './attachment-crypto.service';
import { CleanTestScanner } from '../testing/sprint-context';
import { AttachmentScanService } from './attachment-scan.service';
import { PolicyRegistryService } from './policy-registry.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { CaseAccessPolicyService } from './access-policy.service';
import { FileSignatureService } from './file-signature.service';
import { CaseAttachmentService } from './attachment.service';
import { MalwareScannerContractService } from './malware-scanner.adapter';
import { StructuredLogService } from './structured-log.service';

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP = Buffer.from('RIFF0000WEBPVP8 ', 'latin1');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'latin1');

const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
const patient: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
};
const other: AuthenticatedUser = {
  sub: 'p2',
  user_id: 'p2',
  role: UserRole.PATIENT,
};
const KEY = 'a'.repeat(64);

function sign(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', Buffer.from(KEY, 'hex'))
    .update(body)
    .digest('base64url');
  return `${body}.${mac}`;
}

describe('FileSignatureService — real MIME/signature validation', () => {
  const service = new FileSignatureService();

  it('accepts PNG, JPEG, WebP and a well-formed PDF by signature', () => {
    expect(
      service.detect(PNG.toString('base64'), 'image/png', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }).mimeType,
    ).toBe('image/png');
    expect(
      service.detect(JPEG.toString('base64'), 'image/jpeg', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }).mimeType,
    ).toBe('image/jpeg');
    expect(
      service.detect(WEBP.toString('base64'), 'image/webp', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }).mimeType,
    ).toBe('image/webp');
    expect(
      service.detect(PDF.toString('base64'), 'application/pdf', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }).mimeType,
    ).toBe('application/pdf');
  });

  it('never trusts an extension, declared MIME or unknown signature', () => {
    expect(() =>
      service.detect(PNG.toString('base64'), 'application/pdf', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }),
    ).toThrow('DECLARED_MIME_MISMATCH');
    expect(() =>
      service.detect(
        Buffer.from('not-a-file').toString('base64'),
        'image/png',
        { maxBytes: 1000, allowedMimeTypes: ALLOWED },
      ),
    ).toThrow('FILE_SIGNATURE_REJECTED');
  });

  it('rejects oversize, disallowed types, malformed PDF and active content', () => {
    expect(() =>
      service.detect(PNG.toString('base64'), 'image/png', {
        maxBytes: 8,
        allowedMimeTypes: ALLOWED,
      }),
    ).toThrow('FILE_SIZE_REJECTED');
    expect(() =>
      service.detect(PNG.toString('base64'), 'image/png', {
        maxBytes: 1000,
        allowedMimeTypes: ['image/jpeg'],
      }),
    ).toThrow('FILE_TYPE_NOT_ALLOWED');
    expect(() =>
      service.detect(
        Buffer.from('%PDF-1.4 no trailer', 'latin1').toString('base64'),
        'application/pdf',
        { maxBytes: 1000, allowedMimeTypes: ALLOWED },
      ),
    ).toThrow('MALFORMED_PDF');
    const malicious = Buffer.concat([
      PNG,
      Buffer.from('<script>alert(1)</script>'),
    ]);
    expect(() =>
      service.detect(malicious.toString('base64'), 'image/png', {
        maxBytes: 1000,
        allowedMimeTypes: ALLOWED,
      }),
    ).toThrow('ACTIVE_CONTENT_REJECTED');
  });
});

describe('CaseAttachmentService — private encrypted files and short-lived tokens', () => {
  let previousKey: string | undefined;
  let tempDir: string;
  let harness: ReturnType<typeof createInMemoryHarness>;
  let attachments: CaseAttachmentService;
  let scanService: AttachmentScanService;
  let encryption: EncryptionService;
  const storageKey = 'a'.repeat(32);
  const attachmentId = '11111111-1111-4111-8111-111111111111';
  const caseId = '22222222-2222-4222-8222-222222222222';

  beforeAll(async () => {
    previousKey = process.env.MEDICAL_DATA_KEY;
    process.env.MEDICAL_DATA_KEY = KEY;
    tempDir = await fs.mkdtemp(join(tmpdir(), 'yara-attachments-'));
    encryption = new EncryptionService();
    await fs.writeFile(
      join(tempDir, storageKey),
      encryption.encrypt(PNG.toString('base64')),
      { mode: 0o600 },
    );
    harness = createInMemoryHarness();
    harness.add('ServiceCase', {
      case_id: caseId,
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
      key: 'scanner',
      version: 1,
      active: true,
      config: {
        policy_version: 'test-scanner-v1',
        max_attempts: 3,
        lease_seconds: 60,
        fail_closed: true,
      },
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
        allowed_mime_types: ALLOWED,
        signed_url_ttl_seconds: 60,
      },
    });
    harness.add('CaseAttachment', {
      attachment_id: attachmentId,
      scan_state: 'clean',
      scan_status: 'clean',
      scan_attempts: 0,
      scan_last_error_code: null,
      scan_started_at: null,
      scanned_at: new Date(),
      scanner_name: 'clean-test-scanner',
      quarantined_at: new Date(),
      released_at: new Date(),
      rejected_at: null,
      scan_policy_version: 'test-scanner-v1',
      scan_result_digest: 'test-clean-digest',
      case_id: caseId,
      message_id: null,
      owner_user_id: patient.user_id,
      storage_key: storageKey,
      detected_mime_type: 'image/png',
      declared_mime_type: 'image/png',
      size_bytes: PNG.length,
      sha256: 'hash',
      dedupe_key: null,
      deleted_at: null,
    });
    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;
    const rls = {
      applyActor: jest.fn().mockResolvedValue(undefined),
      withService: (
        _service: string,
        work: (manager: unknown) => Promise<unknown>,
      ) => work(harness.manager),
    } as unknown as RlsContextService;
    const policyRegistry = new PolicyRegistryService();
    const metrics = new OperationalMetricsService(rls);
    scanService = new AttachmentScanService(
      new CleanTestScanner(),
      rls,
      audit,
      policyRegistry,
      metrics,
      new MalwareScannerContractService(),
      new StructuredLogService(),
    );
    attachments = new CaseAttachmentService(
      harness.dataSource,
      new FileSignatureService(),
      new CaseAccessPolicyService(),
      audit,
      rls,
      scanService,
      metrics,
      new AttachmentCryptoService(encryption),
    );
  });

  afterAll(async () => {
    if (previousKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = previousKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('never returns a public URL and binds a signed token to case/user/attachment', async () => {
    const result = await attachments.signedUrl(caseId, attachmentId, patient);
    expect(
      result.url.startsWith(
        `/service-cases/${caseId}/attachments/${attachmentId}/content?`,
      ),
    ).toBe(true);
    const url = new URL(result.url, 'http://localhost');
    const token = url.searchParams.get('token');
    expect(token).toBeTruthy();
    const file = await attachments.download(
      caseId,
      attachmentId,
      patient,
      token as string,
    );
    expect(file.mimeType).toBe('image/png');
    expect(file.bytes.equals(PNG)).toBe(true);
  });

  it('denies cross-patient download even with a valid token', async () => {
    const result = await attachments.signedUrl(caseId, attachmentId, patient);
    const token = new URL(result.url, 'http://localhost').searchParams.get(
      'token',
    ) as string;
    await expect(
      attachments.download(caseId, attachmentId, other, token),
    ).rejects.toThrow('ATTACHMENT_TOKEN_SCOPE_MISMATCH');
    const otherBoundToken = sign({
      attachmentId,
      caseId,
      userId: other.user_id,
      expiresAt: Date.now() + 60_000,
      nonce: 'other',
    });
    await expect(
      attachments.download(caseId, attachmentId, other, otherBoundToken),
    ).rejects.toThrow('CROSS_PATIENT_ACCESS_DENIED');
  });

  it('rejects forged, expired and scope-mismatched tokens', async () => {
    const [body, mac] = sign({
      attachmentId,
      caseId,
      userId: patient.user_id,
      expiresAt: Date.now() + 60_000,
      nonce: 'x',
    }).split('.');
    const forged = `${body[0] === 'A' ? 'B' : 'A'}${body.slice(1)}.${mac}`;
    await expect(
      attachments.download(caseId, attachmentId, patient, forged),
    ).rejects.toThrow('INVALID_ATTACHMENT_TOKEN');
    const expired = sign({
      attachmentId,
      caseId,
      userId: patient.user_id,
      expiresAt: Date.now() - 1,
      nonce: 'x',
    });
    await expect(
      attachments.download(caseId, attachmentId, patient, expired),
    ).rejects.toThrow('ATTACHMENT_TOKEN_EXPIRED_OR_INVALID');
    const otherUser = sign({
      attachmentId,
      caseId,
      userId: 'someone-else',
      expiresAt: Date.now() + 60_000,
      nonce: 'x',
    });
    await expect(
      attachments.download(caseId, attachmentId, patient, otherUser),
    ).rejects.toThrow('ATTACHMENT_TOKEN_SCOPE_MISMATCH');
  });

  it('rejects a path-traversal storage key and a client filename with separators', async () => {
    harness.add('CaseAttachment', {
      attachment_id: '33333333-3333-4333-8333-333333333333',
      scan_state: 'clean',
      scan_status: 'clean',
      scan_attempts: 0,
      scan_last_error_code: null,
      scan_started_at: null,
      scanned_at: new Date(),
      scanner_name: 'clean-test-scanner',
      quarantined_at: new Date(),
      released_at: new Date(),
      rejected_at: null,
      scan_policy_version: 'test-scanner-v1',
      scan_result_digest: 'test-clean-digest',
      case_id: caseId,
      owner_user_id: patient.user_id,
      storage_key: '../evil',
      detected_mime_type: 'image/png',
      declared_mime_type: 'image/png',
      size_bytes: PNG.length,
      sha256: 'hash',
      dedupe_key: null,
      deleted_at: null,
    });
    const token = sign({
      attachmentId: '33333333-3333-4333-8333-333333333333',
      caseId,
      userId: patient.user_id,
      expiresAt: Date.now() + 60_000,
      nonce: 'x',
    });
    await expect(
      attachments.download(
        caseId,
        '33333333-3333-4333-8333-333333333333',
        patient,
        token,
      ),
    ).rejects.toThrow('ATTACHMENT_STORAGE_KEY_INVALID');
    await expect(
      attachments.upload(caseId, patient, {
        declaredMimeType: 'image/png',
        fileName: '../evil.png',
        contentBase64: PNG.toString('base64'),
      }),
    ).rejects.toThrow('INVALID_FILE_NAME');
  });

  it('deduplicates an attachment upload replay', async () => {
    const first = await attachments.upload(caseId, patient, {
      declaredMimeType: 'image/png',
      fileName: 'label.png',
      contentBase64: PNG.toString('base64'),
      idempotencyKey: 'upload-1',
    });
    const replay = await attachments.upload(caseId, patient, {
      declaredMimeType: 'image/png',
      fileName: 'label.png',
      contentBase64: PNG.toString('base64'),
      idempotencyKey: 'upload-1',
    });
    expect(replay.attachment_id).toBe(first.attachment_id);
  });
});
