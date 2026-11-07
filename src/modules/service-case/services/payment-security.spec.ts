import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../entities/service-case.entity';
import {
  createInMemoryHarness,
  type InMemoryHarness,
} from '../testing/in-memory-data-source';
import { CaseAccessPolicyService } from './access-policy.service';
import { CaseWorkflowService } from './workflow.service';
import { CaseOutboxService } from './outbox.service';
import { CasePaymentService } from './payment.service';
import { FinancialLedgerService } from './financial-ledger.service';
import { PolicyRegistryService } from './policy-registry.service';
import { OperationalMetricsService } from './operational-metrics.service';
import {
  UnconfiguredPaymentGateway,
  type GatewayCallbackInput,
  type GatewayCallbackVerificationResult,
  type GatewayInitiationInput,
  type GatewayRefundResult,
  type GatewayVerificationInput,
  type GatewayVerificationResult,
  type PaymentGatewayAdapter,
} from './payment-gateway.adapter';

const patient: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
};
const admin: AuthenticatedUser = {
  sub: 'a1',
  user_id: 'a1',
  role: UserRole.ADMIN,
  permissions: ['service_case.finance.manage'],
};
const CASE_ID = 'case-payment-1';
const AMOUNT = 250000;

class TestGateway implements PaymentGatewayAdapter {
  readonly name = 'test-gateway';
  verifyOutcome: 'verified' | 'failed' | 'pending' | 'throw' = 'verified';
  refundOutcome: 'succeeded' | 'failed' | 'pending' = 'succeeded';
  amountOffset = 0;
  initiateCalls = 0;
  verifyCalls = 0;
  refundCalls = 0;

  async initiate(input: GatewayInitiationInput) {
    await Promise.resolve();
    this.initiateCalls += 1;
    return { authority: `AUTH-${input.paymentReference}`, checkoutUrl: null };
  }

  async verify(
    input: GatewayVerificationInput,
  ): Promise<GatewayVerificationResult> {
    await Promise.resolve();
    this.verifyCalls += 1;
    if (this.verifyOutcome === 'throw') throw new Error('gateway timeout');
    if (this.verifyOutcome === 'pending') {
      return {
        status: 'pending',
        transactionReference: null,
        verifiedAmountMinor: null,
        verifiedCurrency: null,
        errorCode: 'GATEWAY_TIMEOUT',
      };
    }
    if (this.verifyOutcome === 'failed') {
      return {
        status: 'failed',
        transactionReference: null,
        verifiedAmountMinor: null,
        verifiedCurrency: null,
        errorCode: 'GATEWAY_REJECTED',
      };
    }
    return {
      status: 'verified',
      transactionReference: 'TXN-1',
      verifiedAmountMinor: input.expectedAmountMinor + this.amountOffset,
      verifiedCurrency: input.expectedCurrency,
      errorCode: null,
    };
  }

  async verifyCallback(
    _input: GatewayCallbackInput,
  ): Promise<GatewayCallbackVerificationResult> {
    await Promise.resolve();
    void _input;
    return { valid: true, errorCode: null };
  }

  async refund(): Promise<GatewayRefundResult> {
    await Promise.resolve();
    this.refundCalls += 1;
    return this.refundOutcome === 'succeeded'
      ? {
          status: 'succeeded',
          transactionReference: 'REFUND-1',
          errorCode: null,
        }
      : {
          status: 'failed',
          transactionReference: null,
          errorCode: 'GATEWAY_REJECTED',
        };
  }
}

function priceSnapshot() {
  return {
    pricing_config_id: 'price-1',
    pricing_version: 1,
    amount_minor: AMOUNT,
    currency: 'IRR',
    commission_bps: 1200,
    commission_minor: 30000,
    provider_share_minor: 220000,
    captured_at: new Date().toISOString(),
  };
}

function setup(gateway: PaymentGatewayAdapter = new TestGateway()) {
  const harness = createInMemoryHarness();
  harness.add('ServiceCase', {
    case_id: CASE_ID,
    case_number: 'PSC-PAY-1',
    owner_user_id: patient.user_id,
    patient_user_id: patient.user_id,
    status: 'awaiting_payment',
    price_snapshot: priceSnapshot(),
    payment_id: null,
    version: 0,
    assigned_provider_user_id: null,
    conversation_id: null,
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'payment_reconciliation',
    version: 1,
    active: true,
    config: {
      policy_version: 'test-v1',
      interval_minutes: 5,
      max_attempts: 3,
      stale_after_minutes: 30,
    },
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'refund',
    version: 1,
    active: true,
    config: {
      policy_version: 'test-v1',
      allowed_reasons: ['duplicate charge', 'provider unavailable', 'too much'],
      partial_refund_enabled: true,
      automatic_refunds_enabled: false,
      refund_approval_permission: 'service_case.finance.manage',
    },
  });
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
  const applyActor = jest.fn().mockResolvedValue(undefined);
  const audit = { log: auditLog } as unknown as AuditService;
  const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
  const rls = {
    applyActor,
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
  const workflowTransition = jest.fn(
    async (input: { to: string; manager: InMemoryHarness['manager'] }) => {
      const repo = input.manager.getRepository(ServiceCase);
      const row = await repo.findOne({ where: { case_id: CASE_ID } });
      await repo.update(
        { case_id: CASE_ID },
        {
          status: input.to as ServiceCase['status'],
          version: Number(row?.version ?? 0) + 1,
        },
      );
      return { ...(row ?? {}), status: input.to } as ServiceCase;
    },
  );
  const workflow = {
    transition: workflowTransition,
  } as unknown as CaseWorkflowService;
  const policyRegistry = new PolicyRegistryService();
  const metrics = new OperationalMetricsService(rls);
  const ledger = new FinancialLedgerService();
  const payments = new CasePaymentService(
    harness.dataSource,
    gateway,
    new CaseAccessPolicyService(),
    workflow,
    audit,
    outbox,
    rls,
    ledger,
    policyRegistry,
    metrics,
  );
  return {
    harness,
    payments,
    audit,
    outbox,
    workflow,
    rls,
    gateway,
    auditLog,
    outboxEnqueue,
    applyActor,
    workflowTransition,
  };
}

describe('CasePaymentService — server-side verification and financial integrity', () => {
  it('fails closed when no real gateway adapter/credentials are configured', async () => {
    const { payments } = setup(new UnconfiguredPaymentGateway());
    await expect(
      payments.initiate(CASE_ID, patient, 'key-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('creates exactly one payment for a double-click and never trusts a browser success claim', async () => {
    const { payments, gateway, harness } = setup();
    const first = await payments.initiate(CASE_ID, patient, 'key-1');
    const replay = await payments.initiate(CASE_ID, patient, 'key-1');
    expect(replay.payment_id).toBe(first.payment_id);
    expect(harness.repository('CasePayment')).toHaveLength(1);
    const adapter = gateway as TestGateway;
    adapter.verifyOutcome = 'failed';
    const result = await payments.verify(CASE_ID, patient, {
      paymentReference: first.payment_reference,
      status: 'verified', // client claim: MUST be ignored
    });
    expect(result.payment.status).toBe('failed');
    expect(result.caseStatus).toBe('awaiting_payment');
    expect(adapter.verifyCalls).toBe(1);
  });

  it('rejects a forged reference/authority and amount or currency mismatch', async () => {
    const { payments, gateway } = setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await expect(
      payments.verify(CASE_ID, patient, { paymentReference: 'forged' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      payments.verify(CASE_ID, patient, {
        paymentReference: payment.payment_reference,
        authority: 'AUTH-FORGED',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    (gateway as TestGateway).amountOffset = 100;
    const mismatch = await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    expect(mismatch.payment.status).toBe('failed');
    expect(mismatch.payment.last_error_code).toBe(
      'AMOUNT_OR_CURRENCY_MISMATCH',
    );
  });

  it('verifies server-side, queues the case and makes a repeated/late callback idempotent', async () => {
    const { payments, gateway, harness, workflowTransition, outboxEnqueue } =
      setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    const first = await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    expect(first.payment.status).toBe('succeeded');
    expect(first.caseStatus).toBe('awaiting_assignment');
    expect((gateway as TestGateway).verifyCalls).toBe(1);
    expect(workflowTransition).toHaveBeenCalledTimes(2);
    const late = await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    expect(late.caseStatus).toBe('awaiting_assignment');
    expect((gateway as TestGateway).verifyCalls).toBe(1);
    expect(workflowTransition).toHaveBeenCalledTimes(2);
    expect(harness.repository('CasePayment')[0].commission_minor).toBe(30000);
    expect(harness.repository('CasePayment')[0].provider_share_minor).toBe(
      220000,
    );
    expect(outboxEnqueue).not.toHaveBeenCalled();
  });

  it('keeps a timeout in pending_reconciliation and reconciles only through server verification', async () => {
    const { payments, gateway, harness } = setup();
    const adapter = gateway as TestGateway;
    adapter.verifyOutcome = 'pending';
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    expect(harness.repository('CasePayment')[0].status).toBe(
      'reconciliation_required',
    );
    adapter.verifyOutcome = 'verified';
    const reconciled = await payments.reconcile(CASE_ID, admin);
    expect(reconciled.status).toBe('succeeded');
    expect(adapter.verifyCalls).toBe(2);
  });

  it('runs an independent, idempotent, audited refund workflow', async () => {
    const { payments, gateway, workflowTransition, outboxEnqueue, harness } =
      setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    await expect(
      payments.requestRefund(CASE_ID, admin, {
        amountMinor: AMOUNT + 1,
        reason: 'too much',
        idempotencyKey: 'refund-too-much',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      payments.requestRefund(CASE_ID, admin, {
        amountMinor: AMOUNT + 1,
        reason: 'too much',
        idempotencyKey: 'refund-too-much',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const refund = await payments.requestRefund(CASE_ID, admin, {
      amountMinor: AMOUNT,
      reason: 'duplicate charge',
      idempotencyKey: 'refund-1',
    });
    expect(refund.status).toBe('succeeded');
    expect(harness.repository('CaseRefund')).toHaveLength(1);
    expect(workflowTransition).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'refunded', actorKind: 'admin' }),
    );
    expect(outboxEnqueue).toHaveBeenCalled();
    const replay = await payments.requestRefund(CASE_ID, admin, {
      amountMinor: AMOUNT,
      reason: 'duplicate charge',
      idempotencyKey: 'refund-1',
    });
    expect(replay.refund_id).toBe(refund.refund_id);
    expect((gateway as TestGateway).refundCalls).toBe(1);
  });

  it('never marks a refund complete when the gateway rejects or times out', async () => {
    const { payments, gateway, workflowTransition } = setup();
    const adapter = gateway as TestGateway;
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    adapter.refundOutcome = 'failed';
    const refund = await payments.requestRefund(CASE_ID, admin, {
      amountMinor: AMOUNT,
      reason: 'provider unavailable',
      idempotencyKey: 'refund-failed',
    });
    expect(refund.status).toBe('failed');
    expect(workflowTransition).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: 'refunded' }),
    );
  });
  it('rejects a conflicting callback after a successful verification', async () => {
    const { payments } = setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    await expect(
      payments.verify(CASE_ID, patient, {
        paymentReference: payment.payment_reference,
        signature: 'different-signature',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('processes simultaneous identical callbacks once', async () => {
    const { payments, gateway, harness, workflowTransition } = setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    const input = { paymentReference: payment.payment_reference };
    const results = await Promise.allSettled([
      payments.verify(CASE_ID, patient, input),
      payments.verify(CASE_ID, patient, input),
    ]);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect((gateway as TestGateway).verifyCalls).toBe(1);
    expect(harness.repository('GatewayCallback')).toHaveLength(1);
    expect(
      harness
        .repository('FinancialEvent')
        .filter((row) => row.event_type === 'payment.succeeded'),
    ).toHaveLength(1);
    expect(workflowTransition).toHaveBeenCalledTimes(2);
  });

  it('supports a controlled partial refund followed by completion', async () => {
    const { payments, gateway, harness } = setup();
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    const half = AMOUNT / 2;
    const first = await payments.requestRefund(CASE_ID, admin, {
      amountMinor: half,
      reason: 'duplicate charge',
      idempotencyKey: 'partial-1',
    });
    expect(first.status).toBe('partial');
    expect(harness.repository('CasePayment')[0].status).toBe(
      'partially_refunded',
    );
    expect(Number(harness.repository('CasePayment')[0].refunded_minor)).toBe(
      half,
    );
    const second = await payments.requestRefund(CASE_ID, admin, {
      amountMinor: half,
      reason: 'duplicate charge',
      idempotencyKey: 'partial-2',
    });
    expect(second.status).toBe('succeeded');
    expect(harness.repository('CasePayment')[0].status).toBe('refunded');
    expect(Number(harness.repository('CasePayment')[0].refunded_minor)).toBe(
      AMOUNT,
    );
    expect((gateway as TestGateway).refundCalls).toBe(2);
    expect(harness.repository('CaseRefund')).toHaveLength(2);
  });

  it('makes reconciliation idempotent within its dedupe window', async () => {
    const { payments, gateway, harness } = setup();
    const adapter = gateway as TestGateway;
    adapter.verifyOutcome = 'pending';
    const payment = await payments.initiate(CASE_ID, patient, 'key-1');
    await payments.verify(CASE_ID, patient, {
      paymentReference: payment.payment_reference,
    });
    adapter.verifyOutcome = 'verified';
    const first = await payments.reconcile(CASE_ID, admin);
    const second = await payments.reconcile(CASE_ID, admin);
    expect(first.status).toBe('succeeded');
    expect(second.status).toBe('succeeded');
    expect(adapter.verifyCalls).toBe(2);
    expect(harness.repository('FinancialReconciliationRun')).toHaveLength(1);
    expect(harness.repository('FinancialReconciliationRun')[0].status).toBe(
      'completed',
    );
  });

  it('expires stale payments without ever guessing success', async () => {
    const { payments, harness, outboxEnqueue } = setup();
    await payments.initiate(CASE_ID, patient, 'key-1');
    harness.repository('CasePayment')[0].reconciliation_due_at = new Date(
      Date.now() - 60 * 60_000,
    );
    const expired = await payments.expirePayments(new Date());
    expect(expired).toBe(1);
    expect(harness.repository('CasePayment')[0].status).toBe('expired');
    expect(
      harness
        .repository('FinancialEvent')
        .some((row) => row.event_type === 'payment.expired'),
    ).toBe(true);
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({ eventType: 'payment.expired' }),
    );
  });
});
