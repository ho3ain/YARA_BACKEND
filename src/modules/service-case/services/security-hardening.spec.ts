import { validate } from 'class-validator';
import { readFileSync } from 'fs';
import { join } from 'path';

import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../entities/service-case.entity';
import { CreateCaseDto } from '../dto/case.dto';
import { CaseAccessPolicyService } from './access-policy.service';
import {
  caseResponse,
  paymentResponse,
  messageResponse,
  attachmentResponse,
} from './response.mapper';
import {
  AUTHORIZATION_MATRIX,
  CASE_OPERATIONS,
  CASE_ROLES,
} from './authorization-matrix';

const root = join(__dirname, '..', '..', '..', '..');
const read = (relative: string) => readFileSync(join(root, relative), 'utf8');

describe('Security hardening / negative testing', () => {
  it('publishes a complete authorization matrix', () => {
    expect(CASE_ROLES).toContain('support');
    expect(CASE_ROLES).toContain('worker');
    expect(CASE_OPERATIONS.length).toBeGreaterThan(15);
    expect(
      AUTHORIZATION_MATRIX.every((rule) => rule.operation.length > 0),
    ).toBe(true);
    const support = AUTHORIZATION_MATRIX.find(
      (rule) => rule.role === 'support' && rule.operation === 'case.read',
    );
    expect(support?.scope).toBe('none');
    const adminRefund = AUTHORIZATION_MATRIX.find(
      (rule) => rule.role === 'admin' && rule.operation === 'refund.request',
    );
    expect(adminRefund?.requiresPermission).toBe('service_case.finance.manage');
  });

  it('denies support and unknown roles at the application boundary', () => {
    const service = new CaseAccessPolicyService();
    const row = {
      case_id: 'case-1',
      owner_user_id: 'p1',
      patient_user_id: 'p1',
      status: 'in_consultation',
      payment_id: null,
    } as unknown as ServiceCase;
    for (const role of [
      UserRole.SUPPORT,
      UserRole.CAREGIVER,
      UserRole.DOCTOR,
    ]) {
      const actor = { sub: 'x', user_id: 'x', role } as AuthenticatedUser;
      expect(service.decide(actor, row, 'read').allowed).toBe(false);
    }
  });

  it('rejects mass-assigned privilege fields through whitelist validation', async () => {
    const dto = Object.assign(new CreateCaseDto(), {
      question: 'سلام',
      role: 'admin',
      owner_user_id: 'someone-else',
      status: 'completed',
      is_admin: true,
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: false,
    });
    expect(errors).toHaveLength(0);
    const stripped = dto as unknown as Record<string, unknown>;
    expect(stripped.role).toBeUndefined();
    expect(stripped.status).toBeUndefined();
    expect(stripped.owner_user_id).toBeUndefined();
    expect(stripped.is_admin).toBeUndefined();
  });

  it('never maps encrypted columns, dedupe keys or storage keys into API responses', () => {
    const row = {
      case_id: 'c1',
      case_number: 'N1',
      domain: 'pharmacist_services',
      service_type_key: 'text_consultation',
      status: 'draft',
      priority: 'standard',
      topic_id: null,
      intent_id: null,
      catalog_snapshot: null,
      price_snapshot: null,
      policy_snapshot: null,
      policy_snapshot_version: 1,
      payment_id: null,
      conversation_id: null,
      assigned_provider_user_id: null,
      follow_up_count: 0,
      question_encrypted: 'SECRET',
      create_dedupe_key: 'SECRET',
      created_at: new Date(),
    } as unknown as Record<string, unknown>;
    const serialized = JSON.stringify({
      case: caseResponse(row as never),
      payment: paymentResponse({
        payment_id: 'p1',
        case_id: 'c1',
        gateway: 'g',
        payment_reference: 'r',
        authority: null,
        amount_minor: 1,
        currency: 'IRR',
        commission_bps: 0,
        commission_minor: 0,
        provider_share_minor: 1,
        status: 'initiated',
        transaction_reference: null,
        verified_at: null,
        failed_at: null,
        last_error_code: null,
      } as never),
      message: messageResponse({
        message_id: 'm1',
        conversation_id: 'cv1',
        case_id: 'c1',
        conversation_seq: 1,
        sender_user_id: 'p1',
        sender_role: 'patient',
        message_type: 'text',
        read_at: null,
        created_at: new Date(),
        content_encrypted: 'SECRET',
      } as never),
      attachment: attachmentResponse({
        attachment_id: 'a1',
        case_id: 'c1',
        detected_mime_type: 'image/png',
        size_bytes: 1,
        scan_status: 'clean',
        scan_state: 'clean',
        scan_attempts: 0,
        created_at: new Date(),
        storage_key: 'SECRET',
        dedupe_key: 'SECRET',
        sha256: 'SECRET',
      } as never),
    });
    expect(serialized).not.toContain('SECRET');
    expect(serialized).not.toContain('content_encrypted');
    expect(serialized).not.toContain('storage_key');
  });

  it('contains no unsafe logging, ignored types, secrets or dynamic SQL in new sources', () => {
    const files = [
      'src/modules/service-case/services/payment.service.ts',
      'src/modules/service-case/services/attachment-scan.service.ts',
      'src/modules/service-case/services/case.service.ts',
      'src/modules/service-case/services/outbox.service.ts',
      'src/modules/pharmacist-services/services/assignment.service.ts',
      'src/modules/pharmacist-services/services/pharmacist-admin.service.ts',
    ]
      .map(read)
      .join('\n');
    expect(files).not.toContain('console.log');
    expect(files).not.toContain('@ts-ignore');
    expect(files).not.toMatch(/\bany\b/);
    expect(files).not.toMatch(/ghp_|github_pat_|BEGIN PRIVATE KEY/);
    expect(files).not.toContain('eval(');
    expect(files).not.toContain('SELECT * FROM ' + '${');
  });

  it('keeps rate limiting and the standard error filter in the real app graph', () => {
    const appModule = read('src/app.module.ts');
    const filter = read('src/common/filters/all-exceptions.filter.ts');
    expect(appModule).toContain('ThrottlerGuard');
    expect(filter).toContain('AllExceptionsFilter');
    expect(filter).toContain('safeRequestTarget');
  });
});
