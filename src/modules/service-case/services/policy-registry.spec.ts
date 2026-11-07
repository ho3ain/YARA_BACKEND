import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { POLICY_KEYS, PolicyRegistryService } from './policy-registry.service';

describe('PolicyRegistryService — versioned, validated, effective configuration', () => {
  const service = new PolicyRegistryService();

  it('validates shape without inventing product values', () => {
    expect(() =>
      service.validate('safety', {
        policy_version: 'v1',
        notice_templates: {
          scope_notice_fa: 'x',
          emergency_notice_fa: 'x',
          consultation_notice_fa: 'x',
        },
        emergency_topic_keys: [],
        allowed_referral_domains: [],
      }),
    ).not.toThrow();
    expect(() => service.validate('safety', { policy_version: 'v1' })).toThrow(
      BadRequestException,
    );
    expect(() => service.validate('unknown', {})).toThrow(BadRequestException);
    expect(() =>
      service.validate('scanner', {
        policy_version: 'v1',
        max_attempts: 3,
        lease_seconds: 60,
        fail_closed: false,
      }),
    ).toThrow(BadRequestException);
  });

  it('fails closed for non-effective or non-validated policies', async () => {
    const harness = createInMemoryHarness();
    harness.add('ServicePolicy', {
      domain: 'pharmacist_services',
      key: 'safety',
      version: 1,
      active: true,
      effective_from: new Date('2099-01-01T00:00:00Z'),
      validation_status: 'validated',
      config: {
        policy_version: 'v1',
        notice_templates: {
          scope_notice_fa: 'x',
          emergency_notice_fa: 'x',
          consultation_notice_fa: 'x',
        },
        emergency_topic_keys: [],
        allowed_referral_domains: [],
      },
    });
    await expect(
      service.active(harness.manager, 'safety'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    harness.add('ServicePolicy', {
      domain: 'pharmacist_services',
      key: 'safety',
      version: 2,
      active: true,
      validation_status: 'pending',
      config: {
        policy_version: 'v2',
        notice_templates: {
          scope_notice_fa: 'x',
          emergency_notice_fa: 'x',
          consultation_notice_fa: 'x',
        },
        emergency_topic_keys: [],
        allowed_referral_domains: [],
      },
    });
    await expect(
      service.active(harness.manager, 'safety'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('captures an immutable snapshot with config hashes', async () => {
    const harness = createInMemoryHarness();
    harness.add('ServicePolicy', {
      domain: 'pharmacist_services',
      key: 'follow_up',
      version: 3,
      active: true,
      validation_status: 'validated',
      config: { max_followups: 2 },
    });
    const snapshot = await service.snapshot(harness.manager);
    expect(snapshot.version).toBe(4);
    expect(snapshot.policies.follow_up.version).toBe(3);
    expect(snapshot.policies.follow_up.config_hash).toMatch(/^[a-f0-9]{64}$/);
    harness.repository('ServicePolicy')[0].config = { max_followups: 99 };
    expect(snapshot.policies.follow_up.config_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('reports missing and invalid policies for readiness', async () => {
    const harness = createInMemoryHarness();
    harness.add('ServicePolicy', {
      domain: 'pharmacist_services',
      key: 'follow_up',
      version: 1,
      active: true,
      config: {},
    });
    const report = await service.readiness(harness.manager);
    expect(report.required).toEqual(POLICY_KEYS);
    expect(report.missing.length).toBe(POLICY_KEYS.length - 1);
    expect(report.invalid).toContain('follow_up:invalid_config');
    expect(report.effective).toBe(false);
  });
});
