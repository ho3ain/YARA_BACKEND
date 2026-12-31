import { TestGateway } from '../../service-case/testing/sprint-context';
import { ServiceCatalogService } from '../../service-case/services/pricing.service';
import { PricingConfig } from '../../service-case/entities/service-catalog.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type { DataSource, EntityManager } from 'typeorm';
import {
  DOCTOR_SERVICE_TYPE_DESCRIPTOR,
  FROZEN_DEFAULTS,
  SUBSCRIPTION_CONVERGENCE,
} from '../constants';
import { CommerceHarness } from '../testing/commerce-harness';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { SubscriptionService } from './subscription.service';
import { WalletService } from './wallet.service';
import { CheckoutService } from './checkout.service';
import { SubscriptionGatewayService } from './subscription-gateway.service';
import { CommercePricingBridgeService } from './pricing-bridge.service';

const ACTOR = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const NOW = new Date('2026-11-07T10:00:00Z');

const patient: AuthenticatedUser = {
  sub: USER,
  user_id: USER,
  role: UserRole.PATIENT,
  permissions: [],
};

function dataSource(harness: CommerceHarness): DataSource {
  return {
    transaction: (work: (manager: EntityManager) => Promise<unknown>) =>
      harness.manager.transaction(work),
  } as unknown as DataSource;
}

function services(harness: CommerceHarness) {
  const policies = new CommercePolicyService();
  const trials = new FreeTrialService(policies);
  const wallet = new WalletService();
  const subscriptions = new SubscriptionService(policies, trials, wallet);
  const checkout = new CheckoutService(
    policies,
    trials,
    subscriptions,
    wallet,
    new TestGateway(),
  );
  const gateway = new SubscriptionGatewayService(
    dataSource(harness),
    subscriptions,
    policies,
  );
  const bridge = new CommercePricingBridgeService(policies);
  return { policies, trials, wallet, subscriptions, checkout, gateway, bridge };
}

async function seed(harness: CommerceHarness, s: ReturnType<typeof services>) {
  await s.policies.seedDefaults(harness.manager, ACTOR, NOW);
  await s.subscriptions.seedPlans(harness.manager, ACTOR, NOW);
}

describe('Owner resolution 2026-11-07 — option A on every conflict', () => {
  it('declares converged subscription and a DISABLED doctor descriptor', () => {
    expect(SUBSCRIPTION_CONVERGENCE.mode).toBe('converged');
    expect(SUBSCRIPTION_CONVERGENCE.legacy_501_routes_replaced).toBe(true);
    expect(DOCTOR_SERVICE_TYPE_DESCRIPTOR.enabled).toBe(false);
    expect(DOCTOR_SERVICE_TYPE_DESCRIPTOR.fee_minor).toBeNull();
    expect(FROZEN_DEFAULTS.pricing.single_price_minor).toBe(500_000);
  });

  it('C-04 A: ServiceCatalogService honours explicit share amounts, not bps', () => {
    const catalog = new ServiceCatalogService();
    const row = {
      pricing_config_id: 'pricing-1',
      version: 1,
      amount_minor: 500_000,
      currency: 'IRR',
      commission_bps: 9999,
      provider_share_minor: 350_000,
      platform_share_minor: 150_000,
      active: true,
      effective_from: NOW,
      validation_status: 'validated',
      approval_status: 'awaiting_product_approval',
      schema_version: 1,
    } as PricingConfig;
    const snapshot = catalog.buildSnapshot(row, NOW);
    expect(snapshot.provider_share_minor).toBe(350_000);
    expect(snapshot.commission_minor).toBe(150_000);
    expect(snapshot.amount_minor).toBe(500_000);

    const invalid = { ...row, provider_share_minor: 300_000 } as PricingConfig;
    expect(() => catalog.buildSnapshot(invalid, NOW)).toThrow(
      'INVALID_EXPLICIT_PRICING_SPLIT',
    );

    const legacy = {
      ...row,
      provider_share_minor: null,
      platform_share_minor: null,
      commission_bps: 3000,
    } as PricingConfig;
    expect(catalog.buildSnapshot(legacy, NOW).provider_share_minor).toBe(
      350_000,
    );
  });

  it('gap 21: one canonical pricing source, mirrored into the versioned catalog', async () => {
    const harness = new CommerceHarness();
    const s = services(harness);
    await seed(harness, s);
    const first = await s.bridge.sync(harness.manager, ACTOR, NOW);
    expect(first.pricing.amount_minor).toBe(500_000);
    expect(first.pricing.provider_share_minor).toBe(350_000);
    expect(first.pricing.platform_share_minor).toBe(150_000);
    expect(first.pricing.commission_bps).toBe(3000);

    const catalog = new ServiceCatalogService();
    const active = await catalog.activePricing(
      harness.manager,
      first.service_type.service_type_id,
      NOW,
    );
    expect(active.provider_share_minor).toBe(350_000);

    await s.policies.change(harness.manager, {
      key: 'pricing',
      patch: {
        single_price_minor: 600_000,
        provider_share_minor: 420_000,
        platform_share_minor: 180_000,
      },
      actorUserId: ACTOR,
      reason: 'owner finalised price',
      now: NOW,
    });
    await s.policies.reconfirm(
      harness.manager,
      'pricing',
      2,
      ACTOR,
      'second approval',
      NOW,
    );
    const second = await s.bridge.sync(harness.manager, ACTOR, NOW);
    expect(second.pricing.version).toBe(2);
    expect(second.pricing.amount_minor).toBe(600_000);
    expect(second.pricing.provider_share_minor).toBe(420_000);
    expect(
      harness.all('PricingConfig').filter((r) => r.active === true),
    ).toHaveLength(1);
  });

  it('C-01 A: real subscription endpoints, positive/negative/idempotent', async () => {
    const harness = new CommerceHarness();
    const s = services(harness);
    await seed(harness, s);

    await s.checkout.topUpCash(harness.manager, {
      userId: USER,
      amountMinor: 500_000,
      paymentReference: 'PAY-CONVERGED',
      authority: null,
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'topup-converged',
      now: NOW,
    });
    const order = await s.checkout.createOrder(harness.manager, {
      caseId: 'converged-case',
      userId: USER,
      method: 'cash',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-converged',
      now: NOW,
    });
    await s.subscriptions.createPlan(harness.manager, {
      key: 'pro_8',
      quotaPerPeriod: 8,
      priceMinor: 500_000,
      durationDays: 30,
      actorUserId: ACTOR,
      reason: 'owner approved test fixture',
    });
    await s.subscriptions.activatePlan(
      harness.manager,
      'pro_8',
      ACTOR,
      'owner approved activation',
    );

    await expect(s.gateway.plans()).resolves.toHaveLength(1);
    await expect(s.gateway.serviceTypeDescriptor()).resolves.toMatchObject({
      supported: true,
      pharmacist_only: true,
    });
    await expect(
      s.gateway.subscribe(patient, {
        planKey: 'pro_8',
        orderId: 'not-a-real-order',
      }),
    ).rejects.toThrow('ORDER_NOT_FOUND_OR_NOT_OWNED');

    const subscription = await s.gateway.subscribe(patient, {
      planKey: 'pro_8',
      orderId: order.order_id,
    });
    expect(subscription.quota_total).toBe(8);

    harness.add('ServiceCase', {
      case_id: 'converged-case',
      owner_user_id: USER,
      patient_user_id: USER,
      assigned_provider_user_id: null,
      status: 'in_consultation',
    });
    await expect(
      s.gateway.caseStatus(patient, 'converged-case'),
    ).resolves.toMatchObject({ eligible: true, remaining_quota: 8 });

    await s.gateway.consumeCaseQuota(patient, 'converged-case', 'quota-key-1');
    await s.gateway.consumeCaseQuota(patient, 'converged-case', 'quota-key-1');
    expect(harness.all('QuotaConsumption')).toHaveLength(1);

    harness.add('ServiceCase', {
      case_id: 'other-case',
      owner_user_id: OTHER,
      patient_user_id: OTHER,
      status: 'in_consultation',
    });
    await expect(s.gateway.caseStatus(patient, 'other-case')).rejects.toThrow(
      'CROSS_PATIENT_ACCESS_DENIED',
    );
    await expect(
      s.gateway.consumeCaseQuota(patient, 'other-case', 'quota-key-2'),
    ).rejects.toThrow('CROSS_PATIENT_ACCESS_DENIED');
  });
});
