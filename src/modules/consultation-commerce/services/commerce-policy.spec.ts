import { CommerceHarness } from '../testing/commerce-harness';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import {
  FROZEN_DEFAULTS,
  SAFE_MEDICAL_MIME_WHITELIST,
  tomanToMinor,
} from '../constants';
import { hashConfig, safeCommerceMetadata } from './helpers';

const ACTOR = '11111111-1111-1111-1111-111111111111';
const SEED_NOW = new Date('2026-11-01T00:00:00Z');

describe('Consultation commerce — versioned owner-frozen policies', () => {
  let harness: CommerceHarness;
  let policies: CommercePolicyService;

  beforeEach(async () => {
    harness = new CommerceHarness();
    policies = new CommercePolicyService();
    await policies.seedDefaults(harness.manager, ACTOR, SEED_NOW);
  });

  it('seeds every owner-frozen value with the exact IRR conversion', () => {
    const rows = harness.all('CommercePolicy');
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.approval_status === 'owner_frozen')).toBe(
      true,
    );
    expect(rows.every((row) => row.version === 1)).toBe(true);
    expect(tomanToMinor(50_000)).toBe(500_000);
    expect(tomanToMinor(35_000)).toBe(350_000);
    expect(tomanToMinor(15_000)).toBe(150_000);
    expect(tomanToMinor(100_000)).toBe(1_000_000);
    expect(FROZEN_DEFAULTS.pricing.single_price_minor).toBe(
      FROZEN_DEFAULTS.pricing.provider_share_minor +
        FROZEN_DEFAULTS.pricing.platform_share_minor,
    );
    expect(FROZEN_DEFAULTS.files.allowed_mime_types).not.toContain(
      'image/webp',
    );
    expect(SAFE_MEDICAL_MIME_WHITELIST).toContain('image/webp');
    expect(FROZEN_DEFAULTS.safety.notice_text_fa).toBeNull();
    expect(FROZEN_DEFAULTS.pro.plan_prices_minor).toBeNull();
    expect(FROZEN_DEFAULTS.pro.duration_days).toBeNull();
    expect(FROZEN_DEFAULTS.doctor.fee_minor).toBeNull();
  });

  it('keeps an immutable snapshot and requires reconfirmation for dangerous changes', async () => {
    const before = await policies.snapshot(harness.manager);
    expect(before.policies.pricing.single_price_minor).toBe(500_000);

    const pending = await policies.change(harness.manager, {
      key: 'pricing',
      patch: {
        single_price_minor: 600_000,
        provider_share_minor: 420_000,
        platform_share_minor: 180_000,
      },
      actorUserId: ACTOR,
      reason: 'owner-requested price review',
      now: SEED_NOW,
    });
    expect(pending.version).toBe(2);
    expect(pending.approval_status).toBe('awaiting_reconfirmation');
    expect(pending.active).toBe(false);
    expect(
      (await policies.effective(harness.manager, 'pricing')).single_price_minor,
    ).toBe(500_000);
    expect(
      (await policies.snapshot(harness.manager)).policies.pricing
        .single_price_minor,
    ).toBe(500_000);
    expect(before.policies.pricing.single_price_minor).toBe(500_000);

    await policies.reconfirm(
      harness.manager,
      'pricing',
      2,
      ACTOR,
      'second approval recorded',
      SEED_NOW,
    );
    expect(
      (await policies.effective(harness.manager, 'pricing')).single_price_minor,
    ).toBe(600_000);
    const history = await policies.historyFor(harness.manager, 'pricing');
    expect(history).toHaveLength(1);
    expect(history[0].required_reconfirmation).toBe(true);
    expect(history[0].reconfirmed_by).toBe(ACTOR);
  });

  it('fails closed on every value the owner left open', async () => {
    await expect(
      policies.change(harness.manager, {
        key: 'wallet',
        patch: { cash_withdrawal_enabled: true },
        actorUserId: ACTOR,
        reason: 'attempt to enable withdrawal',
      }),
    ).rejects.toThrow('WALLET_WITHDRAWAL_NEEDS_LEGAL_APPROVAL');
    await expect(
      policies.change(harness.manager, {
        key: 'files',
        patch: { allowed_mime_types: ['application/x-msdownload'] },
        actorUserId: ACTOR,
        reason: 'attempt unsafe format',
      }),
    ).rejects.toThrow('COMMERCE_POLICY_INVALID');
    await expect(
      policies.change(harness.manager, {
        key: 'doctor',
        patch: { enabled: true },
        actorUserId: ACTOR,
        reason: 'attempt doctor service without fee',
      }),
    ).rejects.toThrow('DOCTOR_FEE_NOT_DECIDED');
    await expect(
      policies.change(harness.manager, {
        key: 'safety',
        patch: { notice_text_fa: 'متن حدسی' },
        actorUserId: ACTOR,
        reason: 'attempt unapproved legal wording',
      }),
    ).rejects.toThrow('SAFETY_NOTICE_NEEDS_LEGAL_APPROVAL');
    await expect(
      policies.change(harness.manager, {
        key: 'pricing',
        patch: { currency: 'USD' },
        actorUserId: ACTOR,
        reason: 'attempt currency drift',
      }),
    ).rejects.toThrow('COMMERCE_POLICY_INVALID');
    expect(harness.all('CommercePolicy')).toHaveLength(10);
  });

  it('never mutates an existing user quota when the initial trial count changes', async () => {
    const trials = new FreeTrialService(policies);
    const oldUser = 'user-old';
    const newUser = 'user-new';
    expect(
      (await trials.ensureQuota(harness.manager, oldUser)).initial_count,
    ).toBe(2);
    await policies.change(harness.manager, {
      key: 'trial',
      patch: { initial_count: 5 },
      actorUserId: ACTOR,
      reason: 'sales team changed new-user trials',
      now: SEED_NOW,
    });
    expect(
      (await trials.ensureQuota(harness.manager, oldUser)).initial_count,
    ).toBe(2);
    expect(
      (await trials.ensureQuota(harness.manager, newUser)).initial_count,
    ).toBe(5);
  });

  it('produces deterministic hashes and PHI-free metadata', () => {
    expect(hashConfig({ b: 2, a: 1 })).toBe(hashConfig({ a: 1, b: 2 }));
    expect(hashConfig({ a: 1 })).not.toBe(hashConfig({ a: 2 }));
    const safe = safeCommerceMetadata({
      case_number: 'PSC-1',
      token: 'secret-value',
      password: 'secret',
      note: 'x'.repeat(300),
      nested: { a: 1 },
      severity: 'critical',
    });
    expect(safe.token).toBeUndefined();
    expect(safe.password).toBeUndefined();
    expect(safe.note).toBe('[redacted-long-value]');
    expect(safe.nested).toBe('[redacted-object]');
    expect(safe.case_number).toBe('PSC-1');
  });
});
