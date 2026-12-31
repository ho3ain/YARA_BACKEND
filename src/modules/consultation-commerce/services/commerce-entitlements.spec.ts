import { TestGateway } from '../../service-case/testing/sprint-context';
import { UnconfiguredPaymentGateway } from '../../service-case/services/payment-gateway.adapter';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CommerceHarness } from '../testing/commerce-harness';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { SubscriptionService } from './subscription.service';
import { WalletService } from './wallet.service';
import { CheckoutService } from './checkout.service';

const ACTOR = '22222222-2222-2222-2222-222222222222';
const USER = '33333333-3333-3333-3333-333333333333';
const NOW = new Date('2026-11-07T10:00:00Z');

function actor(userId: string, role: UserRole): AuthenticatedUser {
  return { sub: userId, user_id: userId, role, permissions: [] };
}

describe('Consultation commerce — Free Trial, Pro, wallets and checkout', () => {
  let harness: CommerceHarness;
  let policies: CommercePolicyService;
  let trials: FreeTrialService;
  let subscriptions: SubscriptionService;
  let wallet: WalletService;
  let checkout: CheckoutService;

  beforeEach(async () => {
    harness = new CommerceHarness();
    policies = new CommercePolicyService();
    trials = new FreeTrialService(policies);
    wallet = new WalletService();
    subscriptions = new SubscriptionService(policies, trials, wallet);
    checkout = new CheckoutService(
      policies,
      trials,
      subscriptions,
      wallet,
      new TestGateway(),
    );
    await policies.seedDefaults(harness.manager, ACTOR, NOW);
    await subscriptions.seedPlans(harness.manager, ACTOR, NOW);
  });

  it('gives exactly two lifetime chances and refuses auto-consumption', async () => {
    for (let i = 1; i <= 2; i += 1) {
      await trials.consume(harness.manager, {
        userId: USER,
        caseId: `case-${i}`,
        serviceTypeKey: 'pharmacist',
        explicitChoice: 'free_trial',
        idempotencyKey: `trial-${i}`,
        now: NOW,
      });
    }
    const quota = await trials.ensureQuota(harness.manager, USER, NOW);
    expect(quota.initial_count).toBe(2);
    expect(quota.remaining_count).toBe(0);
    expect(quota.wiped_by_pro).toBe(false);
    await expect(
      trials.consume(harness.manager, {
        userId: USER,
        caseId: 'case-3',
        serviceTypeKey: 'pharmacist',
        explicitChoice: 'free_trial',
        idempotencyKey: 'trial-3',
        now: NOW,
      }),
    ).rejects.toThrow('NO_FREE_TRIAL_REMAINING');
    await expect(
      trials.consume(harness.manager, {
        userId: USER,
        caseId: 'case-4',
        serviceTypeKey: 'pharmacist',
        explicitChoice: 'cash',
        idempotencyKey: 'trial-4',
        now: NOW,
      }),
    ).rejects.toThrow('TRIAL_CONSUMPTION_REQUIRES_EXPLICIT_CHOICE');
    expect(harness.all('UserWallet')).toHaveLength(0);
  });

  it('keeps the doctor path fail-closed until its fee is decided', async () => {
    await expect(
      checkout.createOrder(harness.manager, {
        caseId: 'doctor-case-1',
        userId: USER,
        method: 'free_trial',
        serviceTypeKey: 'doctor',
        idempotencyKey: 'doctor-order-1',
        now: NOW,
      }),
    ).rejects.toThrow('DOCTOR_SERVICE_NOT_ENABLED');
    expect(harness.all('ConsultationOrder')).toHaveLength(0);
  });

  it('a verified cash top-up never consumes or wipes Free Trial', async () => {
    const result = await checkout.topUpCash(harness.manager, {
      userId: USER,
      amountMinor: 500_000,
      paymentReference: 'PAY-1',
      authority: 'AUTH-1',
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'topup-1',
      now: NOW,
    });
    expect(result.status).toBe('verified');
    expect(result.gateway).toBe('test-gateway');
    const balances = await wallet.balances(harness.manager, USER);
    expect(balances.cash_minor).toBe(500_000);
    expect(balances.compensatory_minor).toBe(0);
    expect(
      (await trials.ensureQuota(harness.manager, USER, NOW)).remaining_count,
    ).toBe(2);
    expect(harness.all('WalletLedgerEntry')).toHaveLength(1);
  });

  it('fail-closes when no real gateway is configured', async () => {
    const closed = new CheckoutService(
      policies,
      trials,
      subscriptions,
      wallet,
      new UnconfiguredPaymentGateway(),
    );
    await expect(
      closed.topUpCash(harness.manager, {
        userId: USER,
        amountMinor: 500_000,
        paymentReference: 'PAY-2',
        authority: null,
        signature: null,
        gatewayTimestamp: null,
        idempotencyKey: 'topup-2',
        now: NOW,
      }),
    ).rejects.toThrow('PAYMENT_GATEWAY_NOT_CONFIGURED');
    expect(harness.all('WalletLedgerEntry')).toHaveLength(0);
  });

  it('creates one independent order per case with an immutable price snapshot', async () => {
    await checkout.topUpCash(harness.manager, {
      userId: USER,
      amountMinor: 500_000,
      paymentReference: 'PAY-3',
      authority: null,
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'topup-3',
      now: NOW,
    });
    const order = await checkout.createOrder(harness.manager, {
      caseId: 'case-cash-1',
      userId: USER,
      method: 'cash',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-1',
      now: NOW,
    });
    expect(order.amount_minor).toBe(500_000);
    expect(order.currency).toBe('IRR');
    expect(order.status).toBe('entitlement_consumed');
    expect(order.price_snapshot.provider_share_minor).toBe(350_000);
    expect(order.price_snapshot.platform_share_minor).toBe(150_000);
    expect((await wallet.balances(harness.manager, USER)).cash_minor).toBe(0);

    const replay = await checkout.createOrder(harness.manager, {
      caseId: 'case-cash-1',
      userId: USER,
      method: 'cash',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-1',
      now: NOW,
    });
    expect(replay.order_id).toBe(order.order_id);
    expect(harness.all('ConsultationOrder')).toHaveLength(1);
    expect(harness.all('WalletLedgerEntry')).toHaveLength(2);

    await policies.change(harness.manager, {
      key: 'pricing',
      patch: {
        single_price_minor: 600_000,
        provider_share_minor: 420_000,
        platform_share_minor: 180_000,
      },
      actorUserId: ACTOR,
      reason: 'price review',
      now: NOW,
    });
    await policies.reconfirm(
      harness.manager,
      'pricing',
      2,
      ACTOR,
      'second approval',
      NOW,
    );
    const persisted = harness.all('ConsultationOrder')[0];
    expect(
      (persisted.price_snapshot as Record<string, unknown>).amount_minor,
    ).toBe(500_000);
  });

  it('rolls the whole order back when the wallet has insufficient balance', async () => {
    await expect(
      checkout.createOrder(harness.manager, {
        caseId: 'case-no-funds',
        userId: USER,
        method: 'cash',
        serviceTypeKey: 'pharmacist',
        idempotencyKey: 'order-no-funds',
        now: NOW,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error_code: 'INSUFFICIENT_WALLET_BALANCE',
      }),
    });
    expect(harness.all('ConsultationOrder')).toHaveLength(0);
    expect(harness.all('WalletLedgerEntry')).toHaveLength(0);
  });

  it('Pro purchase wipes remaining trials; quota is consumed once and never carries over', async () => {
    await trials.consume(harness.manager, {
      userId: USER,
      caseId: 'trial-case-1',
      serviceTypeKey: 'pharmacist',
      explicitChoice: 'free_trial',
      idempotencyKey: 'trial-used',
      now: NOW,
    });
    expect(
      (await trials.ensureQuota(harness.manager, USER, NOW)).remaining_count,
    ).toBe(1);

    await checkout.topUpCash(harness.manager, {
      userId: USER,
      amountMinor: 500_000,
      paymentReference: 'PAY-PRO',
      authority: null,
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'topup-pro',
      now: NOW,
    });
    const proOrder = await checkout.createOrder(harness.manager, {
      caseId: 'pro-purchase-case',
      userId: USER,
      method: 'cash',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-pro-purchase',
      now: NOW,
    });
    await subscriptions.createPlan(harness.manager, {
      key: 'pro_8',
      quotaPerPeriod: 8,
      priceMinor: 500_000, // test fixture matching the order, NOT a product price
      durationDays: 30, // test fixture, NOT a product duration decision
      actorUserId: ACTOR,
      reason: 'test fixture for quota behaviour',
    });
    await subscriptions.activatePlan(
      harness.manager,
      'pro_8',
      ACTOR,
      'test fixture activation',
    );
    await subscriptions.purchase(harness.manager, {
      userId: USER,
      planKey: 'pro_8',
      orderId: proOrder.order_id,
      now: NOW,
    });
    const quota = await trials.ensureQuota(harness.manager, USER, NOW);
    expect(quota.remaining_count).toBe(0);
    expect(quota.wiped_by_pro).toBe(true);
    await expect(
      trials.consume(harness.manager, {
        userId: USER,
        caseId: 'trial-after-pro',
        serviceTypeKey: 'pharmacist',
        explicitChoice: 'free_trial',
        idempotencyKey: 'trial-after-pro-key',
        now: NOW,
      }),
    ).rejects.toThrow('TRIAL_WIPED_BY_PRO_PURCHASE');

    await subscriptions.consumeQuota(harness.manager, {
      userId: USER,
      caseId: 'pro-case-1',
      idempotencyKey: 'quota-1',
      now: NOW,
    });
    await subscriptions.consumeQuota(harness.manager, {
      userId: USER,
      caseId: 'pro-case-1',
      idempotencyKey: 'quota-1',
      now: NOW,
    });
    expect(harness.all('QuotaConsumption')).toHaveLength(1);
    expect(await subscriptions.remainingQuota(harness.manager, USER, NOW)).toBe(
      7,
    );

    const later = new Date(NOW.getTime() + 31 * 24 * 60 * 60 * 1000);
    expect(await subscriptions.expire(harness.manager, later)).toBe(1);
    expect(
      await subscriptions.remainingQuota(harness.manager, USER, later),
    ).toBe(0);
    await expect(
      subscriptions.consumeQuota(harness.manager, {
        userId: USER,
        caseId: 'pro-case-2',
        idempotencyKey: 'quota-2',
        now: later,
      }),
    ).rejects.toThrow('NO_ACTIVE_PRO_QUOTA');
  });

  it('a plan without an approved price or duration cannot be sold', async () => {
    await expect(
      subscriptions.activatePlan(
        harness.manager,
        'pro_15',
        ACTOR,
        'try to sell undecided plan',
      ),
    ).rejects.toThrow('PLAN_PRICE_OR_DURATION_NOT_APPROVED');
    expect(await subscriptions.listPlans(harness.manager)).toHaveLength(0);
  });

  it('exposes separated balances and never shows Trial/Pro as cash', async () => {
    const summary = await checkout.entitlements(harness.manager, USER, NOW);
    expect(summary.cash_minor).toBe(0);
    expect(summary.free_trial).toBe(2);
    expect(summary.pro_quota).toBe(0);
    expect(summary.currency).toBe('IRR');
    expect(summary.open_decisions).toContain('psp_provider');
    const emergency = summary.emergency as Record<string, unknown>;
    expect(emergency.legal_approval_pending).toBe(true);
    expect(emergency.notice_text_fa).toBeNull();
    expect(actor(USER, UserRole.PATIENT).user_id).toBe(USER);
  });
});
