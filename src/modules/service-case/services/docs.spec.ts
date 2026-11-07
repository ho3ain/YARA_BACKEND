import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const CANONICAL = [
  'PHARMACIST_SERVICES_ARCHITECTURE.md',
  'PHARMACIST_SERVICES_DATABASE.md',
  'PHARMACIST_SERVICES_SECURITY.md',
  'PHARMACIST_SERVICES_GAP_ANALYSIS.md',
  'PHARMACIST_SERVICES_API_CONTRACT.md',
  'PHARMACIST_SERVICES_PAYMENT_FLOW.md',
  'PHARMACIST_SERVICES_ATTACHMENT_SECURITY.md',
  'PHARMACIST_SERVICES_POLICY_REGISTER.md',
  'PHARMACIST_SERVICES_OPERATIONS_RUNBOOK.md',
  'PHARMACIST_SERVICES_TEST_REPORT.md',
  'PHARMACIST_SERVICES_RELEASE_READINESS.md',
  'PHARMACIST_SERVICES_DECISION_REGISTER.md',
];
const POINTERS = [
  'PHARMACIST_SERVICES_API.md',
  'PHARMACIST_SERVICES_OPERATIONS.md',
  'PHARMACIST_SERVICES_WORKFLOWS.md',
  'PHARMACIST_SERVICES_SPRINT_1_FINAL_REPORT.md',
];

describe('Required final documentation', () => {
  const root = join(__dirname, '..', '..', '..', '..', 'docs');

  it('delivers all twelve canonical documents with real content', () => {
    for (const file of CANONICAL) {
      const path = join(root, file);
      expect(existsSync(path)).toBe(true);
      expect(readFileSync(path, 'utf8').length).toBeGreaterThan(500);
    }
  });

  it('keeps legacy names as non-contradictory pointers', () => {
    for (const file of POINTERS) {
      const path = join(root, file);
      expect(existsSync(path)).toBe(true);
      expect(readFileSync(path, 'utf8').length).toBeGreaterThan(200);
    }
    const apiPointer = readFileSync(
      join(root, 'PHARMACIST_SERVICES_API.md'),
      'utf8',
    );
    expect(apiPointer).toContain('PHARMACIST_SERVICES_API_CONTRACT.md');
    const opsPointer = readFileSync(
      join(root, 'PHARMACIST_SERVICES_OPERATIONS.md'),
      'utf8',
    );
    expect(opsPointer).toContain('PHARMACIST_SERVICES_OPERATIONS_RUNBOOK.md');
  });

  it('never claims full security or hides blocked dependencies', () => {
    const security = readFileSync(
      join(root, 'PHARMACIST_SERVICES_SECURITY.md'),
      'utf8',
    );
    expect(security).toContain('READY FOR SECURITY REVIEW');
    expect(security).toContain('Blocked');
    expect(security).not.toContain('fully secure');
    const operations = readFileSync(
      join(root, 'PHARMACIST_SERVICES_OPERATIONS_RUNBOOK.md'),
      'utf8',
    );
    expect(operations).toContain('Blocked');
    const readiness = readFileSync(
      join(root, 'PHARMACIST_SERVICES_RELEASE_READINESS.md'),
      'utf8',
    );
    expect(readiness).toContain('NOT READY');
    expect(readiness).not.toContain('PRODUCTION READY — تمام');
    expect(readiness).toContain('Backend Core');
    expect(readiness).toContain('Local Runtime');
    expect(readiness).toContain('Security Review');
    expect(readiness).toContain('Frontend Development Ready');
    expect(readiness).toContain('Full Integration');
    expect(readiness).toContain('Staging');
    expect(readiness).toContain('Production');
    expect(
      (operations.match(/^## Runbook/gm) || []).length,
    ).toBeGreaterThanOrEqual(9);
  });

  it('delivers a complete decision register without inventing decisions', () => {
    const decisions = readFileSync(
      join(root, 'PHARMACIST_SERVICES_DECISION_REGISTER.md'),
      'utf8',
    );
    expect(decisions).toContain('D-01');
    expect(decisions).toContain('D-14');
    expect(decisions).toContain('BLOCKED EXTERNAL');
    expect(decisions).toContain('BLOCKED PRODUCT');
    expect(decisions).toContain('Safe Default');
    expect(decisions).not.toContain('تصمیم قطعی تایید شد');
    expect(decisions).toContain('TECHNICALLY ENFORCED');
    expect(decisions).toContain('DEFAULT-DENY');
    expect(decisions).toContain('D-06');
    expect(decisions).toContain('agent must not choose');
  });
});
