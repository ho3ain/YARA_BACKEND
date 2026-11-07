import { readFileSync } from 'fs';
import { join } from 'path';

import { CASE_STATUSES, CASE_TRANSITIONS } from '../constants';
import { POLICY_KEYS } from './policy-registry.service';
import { FINANCIAL_TRANSITIONS } from './financial-state-machine.service';
import { ATTACHMENT_SCAN_STATES } from '../entities/hardening.entity';

const read = (relative: string) =>
  readFileSync(join(__dirname, '..', '..', '..', '..', relative), 'utf8');

describe('Sprint 1 architecture boundaries', () => {
  it('keeps ServiceCase independent of pharmacist identity', () => {
    const entity = read(
      'src/modules/service-case/entities/service-case.entity.ts',
    );
    expect(entity).not.toContain('pharmacist_id');
    expect(entity).toContain('assigned_provider_user_id');
    expect(entity).toContain('domain: ServiceDomain');
  });

  it('keeps Conversation a separate entity from Case', () => {
    const conversation = read(
      'src/modules/service-case/entities/conversation.entity.ts',
    );
    expect(conversation).toContain("name: 'conversations'");
    expect(conversation).toContain("name: 'messages'");
    const caseEntity = read(
      'src/modules/service-case/entities/service-case.entity.ts',
    );
    expect(caseEntity).toContain('conversation_id');
    expect(caseEntity).not.toContain("name: 'conversations'");
  });

  it('prevents the shared Core from importing the Pharmacist domain', () => {
    const module = read('src/modules/service-case/service-case.module.ts');
    expect(module).not.toContain('pharmacist-services/');
    expect(module).toContain('Shared Service & Case Management Core');
  });

  it('reuses the existing platform systems instead of parallel stacks', () => {
    const module = read('src/modules/service-case/service-case.module.ts');
    expect(module).toContain('AuditModule');
    expect(module).toContain('SecurityModule');
    expect(module).toContain('NotificationModule');
    expect(module).toContain('AuthModule');
    expect(module).not.toContain('new AuditService');
  });

  it('defines the frozen 12-state machine', () => {
    expect(CASE_STATUSES).toHaveLength(12);
    expect(CASE_TRANSITIONS.every((rule) => rule.actors.length > 0)).toBe(true);
    expect(CASE_TRANSITIONS.every((rule) => rule.from !== rule.to)).toBe(true);
  });

  it('keeps the hardened policy, financial and scan vocabularies explicit', () => {
    expect(POLICY_KEYS).toHaveLength(9);
    expect(FINANCIAL_TRANSITIONS.length).toBeGreaterThan(10);
    expect(ATTACHMENT_SCAN_STATES).toHaveLength(6);
    const module = read('src/modules/service-case/service-case.module.ts');
    expect(module).toContain('MALWARE_SCANNER');
    expect(module).toContain('PharmacistOpsController');
    expect(module).toContain('OperationalMetricsService');
    expect(module).toContain('PolicyRegistryService');
    const rls = read('src/modules/security/services/rls-context.service.ts');
    expect(rls).toContain('withAdmin');
    expect(rls).toContain('app.rls_permissions');
  });

  it('does not weaken tests or strictness helpers', () => {
    const all = [
      read('src/modules/service-case/constants.ts'),
      read('src/modules/service-case/services/workflow.service.ts'),
      read('src/modules/service-case/services/payment.service.ts'),
      read('src/modules/pharmacist-services/services/assignment.service.ts'),
    ].join('\n');
    expect(all).not.toContain('@ts-ignore');
    expect(all).not.toContain('describe.skip');
    expect(all).not.toContain('it.skip');
  });
});
