import { readFileSync } from 'fs';
import { join } from 'path';

const specText = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'openapi', 'openapi-v1.yaml'),
  'utf8',
);

describe('Sprint 1 + hardening OpenAPI contract', () => {
  it('documents patient, pharmacist, admin and ops surfaces', () => {
    for (const path of [
      '/service-catalog/service-info',
      '/service-catalog/topics',
      '/service-catalog/intents',
      '/service-cases',
      '/service-cases/{id}',
      '/service-cases/{id}/submit',
      '/service-cases/{id}/payment/verify',
      '/service-cases/{id}/messages',
      '/service-cases/{id}/attachments/{attachmentId}',
      '/service-cases/{id}/assignment',
      '/service-cases/{id}/refund-status',
      '/pharmacist-services/queue',
      '/pharmacist-services/cases/{id}/accept',
      '/pharmacist-services/cases/{id}/final-answer',
      '/pharmacist-services/admin/topics',
      '/pharmacist-services/admin/pricing',
      '/pharmacist-services/admin/pharmacists/{id}/credentials/{credentialId}/verify',
      '/pharmacist-services/admin/reports/financial',
      '/pharmacist-services/admin/health',
      '/pharmacist-services/admin/readiness',
      '/pharmacist-services/admin/metrics',
      '/pharmacist-services/admin/metric-keys',
      '/pharmacist-services/admin/job-failures',
      '/pharmacist-services/admin/consents',
      '/connections/{id}/extend',
      '/pharmacist-services/admin/technical-health',
      '/pharmacist-services/admin/dependency-health',
      '/pharmacist-services/admin/operational-readiness',
      '/pharmacist-services/admin/release-readiness',
      '/pharmacist-services/admin/gateway-diagnostics',
      '/pharmacist-services/admin/capability-denials',
      '/service-cases/{id}/health-records',
      '/service-cases/{id}/health-records/{recordId}',
      '/service-cases/{id}/medication-review',
      '/service-cases/{id}/realtime',
      '/service-cases/{id}/voice-sessions',
      '/service-cases/{id}/video-sessions',
      '/service-cases/{id}/subscription',
      '/subscriptions',
      '/subscriptions/plans',
      '/service-catalog/service-types/medication-review',
      '/consultation-lifecycle/patient/policy',
      '/consultation-lifecycle/patient/cases/{caseId}/access',
      '/consultation-lifecycle/patient/cases/{caseId}/end-request',
      '/consultation-lifecycle/provider/policy',
      '/consultation-lifecycle/provider/queue',
      '/consultation-lifecycle/admin/policy',
      '/consultation-lifecycle/admin/end-requests',
      '/consultation-lifecycle/admin/reports/end-reasons',
      '/consultation-lifecycle/admin/appeals',
      '/consultation-lifecycle/admin/surveys',
      '/consultation-lifecycle/admin/reports',
      '/consultation-lifecycle/admin/reports/financial',
      '/consultation-lifecycle/admin/settlements',
    ]) {
      expect(specText).toContain(`  ${path}:`);
    }
  });

  it('declares path parameters, safe mutation responses and canonical errors', () => {
    expect(specText).toContain(
      '/service-cases/{id}/attachments/{attachmentId}:',
    );
    expect(specText).toContain('name: id');
    expect(specText).toContain('name: attachmentId');
    expect(specText).toContain('name: credentialId');
    expect(specText).toContain("'201'");
    expect(specText).toContain('securitySchemes:');
    expect(specText).toContain('name: Idempotency-Key');
    expect(specText).toContain('name: page');
    expect(specText).toContain('CAPABILITY_OUT_OF_SCOPE');
    expect(specText).toContain("'501':");
    expect(specText).toContain('consultation-lifecycle-admin');
  });
});
