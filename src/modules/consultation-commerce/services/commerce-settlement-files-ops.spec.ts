import { TestGateway } from '../../service-case/testing/sprint-context';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CommerceHarness } from '../testing/commerce-harness';
import { FROZEN_DEFAULTS } from '../constants';
import { CommercePolicyService } from './policy.service';
import { FreeTrialService } from './trial.service';
import { SubscriptionService } from './subscription.service';
import { WalletService } from './wallet.service';
import { CheckoutService } from './checkout.service';
import { SettlementService } from './settlement.service';
import { RefundService } from './refund.service';
import { OperationsService } from './operations.service';
import {
  MedicalFileAccessService,
  assertCommerceMedicalFileAccess,
} from './medical-file.service';
import { ConsultationCompletionService } from './completion.service';

const ACTOR = '44444444-4444-4444-4444-444444444444';
const USER = '55555555-5555-5555-5555-555555555555';
const PROVIDER = '66666666-6666-6666-6666-666666666666';
const NOW = new Date('2026-11-07T10:00:00Z');

function actor(userId: string, role: UserRole): AuthenticatedUser {
  return { sub: userId, user_id: userId, role, permissions: [] };
}

const ACCESS_EXPIRES = new Date(NOW.getTime() + 72 * 60 * 60 * 1000);
const openCase = {
  owner_user_id: USER,
  patient_user_id: USER,
  assigned_provider_user_id: PROVIDER,
  status: 'in_consultation',
  access_expires_at: ACCESS_EXPIRES,
};
const closedCase = { ...openCase, status: 'completed' };

describe('Consultation commerce — settlement, refunds, files, operations, completion', () => {
  let harness: CommerceHarness;
  let policies: CommercePolicyService;
  let trials: FreeTrialService;
  let subscriptions: SubscriptionService;
  let wallet: WalletService;
  let checkout: CheckoutService;
  let settlement: SettlementService;
  let refunds: RefundService;
  let operations: OperationsService;
  let files: MedicalFileAccessService;
  let completion: ConsultationCompletionService;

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
    settlement = new SettlementService(policies);
    refunds = new RefundService(policies, trials, wallet);
    operations = new OperationsService();
    files = new MedicalFileAccessService(policies);
    completion = new ConsultationCompletionService(
      settlement,
      files,
      operations,
    );
    await policies.seedDefaults(harness.manager, ACTOR, NOW);
    await subscriptions.seedPlans(harness.manager, ACTOR, NOW);
  });

  it('credits a provider fee only for a completed case with a final answer, once', async () => {
    await expect(
      settlement.creditEarning(harness.manager, {
        caseId: 'case-open',
        providerUserId: PROVIDER,
        finalAnswerPresent: true,
        caseStatus: 'in_consultation',
        orderPriceSnapshot: { provider_share_minor: 350_000 },
        now: NOW,
      }),
    ).rejects.toThrow('EARNING_ELIGIBILITY_NOT_MET');

    const snapshot = {
      provider_share_minor: FROZEN_DEFAULTS.pricing.provider_share_minor,
      captured_at: NOW.toISOString(),
    };
    const first = await settlement.creditEarning(harness.manager, {
      caseId: 'case-done-1',
      providerUserId: PROVIDER,
      finalAnswerPresent: true,
      caseStatus: 'completed',
      orderPriceSnapshot: snapshot,
      now: NOW,
    });
    expect(first?.amount_minor).toBe(350_000);
    const replay = await settlement.creditEarning(harness.manager, {
      caseId: 'case-done-1',
      providerUserId: PROVIDER,
      finalAnswerPresent: true,
      caseStatus: 'completed',
      orderPriceSnapshot: snapshot,
      now: NOW,
    });
    expect(replay?.earning_id).toBe(first?.earning_id);
    expect(harness.all('ProviderEarning')).toHaveLength(1);
    expect(
      (await settlement.providerReport(harness.manager, PROVIDER))
        .balance_minor,
    ).toBe(350_000);
  });

  it('settles every 14 days with a 100,000-Toman reserve and never twice', async () => {
    const snapshot = {
      provider_share_minor: 350_000,
      captured_at: NOW.toISOString(),
    };
    for (let i = 1; i <= 4; i += 1) {
      await settlement.creditEarning(harness.manager, {
        caseId: `earning-${i}`,
        providerUserId: PROVIDER,
        finalAnswerPresent: true,
        caseStatus: 'completed',
        orderPriceSnapshot: snapshot,
        now: NOW,
      });
    }
    // 4 × 35,000 Toman = 1,400,000 IRR; reserve = 1,000,000 IRR.
    const run = await settlement.generateRun(harness.manager, {
      providerUserId: PROVIDER,
      periodEnd: NOW,
      now: NOW,
    });
    expect(run.gross_minor).toBe(1_400_000);
    expect(run.reserved_minor).toBe(1_000_000);
    expect(run.settleable_minor).toBe(400_000);
    expect(run.period_end.getTime() - run.period_start.getTime()).toBe(
      14 * 24 * 60 * 60 * 1000,
    );
    expect(
      await settlement.generateRun(harness.manager, {
        providerUserId: PROVIDER,
        periodEnd: NOW,
        now: NOW,
      }),
    ).toHaveProperty('run_id', run.run_id);

    await settlement.approveRun(
      harness.manager,
      run.run_id,
      ACTOR,
      'finance review completed',
    );
    const paid = await settlement.confirmPayment(harness.manager, {
      runId: run.run_id,
      actorUserId: ACTOR,
      paymentReference: 'BANK-TRX-1',
      reason: 'manual bank transfer recorded',
      now: NOW,
    });
    expect(paid.status).toBe('paid');
    expect(paid.payment_reference).toBe('BANK-TRX-1');
    const report = await settlement.providerReport(harness.manager, PROVIDER);
    expect(report.balance_minor).toBe(1_000_000);
    expect(report.settled_minor).toBe(400_000);
    const twice = await settlement.confirmPayment(harness.manager, {
      runId: run.run_id,
      actorUserId: ACTOR,
      paymentReference: 'BANK-TRX-2',
      reason: 'duplicate attempt',
      now: NOW,
    });
    expect(twice.payment_reference).toBe('BANK-TRX-1');
    expect(
      (await settlement.providerReport(harness.manager, PROVIDER))
        .settled_minor,
    ).toBe(400_000);
  });

  it('refunds by purchase type and blocks automatic refunds by default', async () => {
    await checkout.topUpCash(harness.manager, {
      userId: USER,
      amountMinor: 500_000,
      paymentReference: 'PAY-REFUND',
      authority: null,
      signature: null,
      gatewayTimestamp: null,
      idempotencyKey: 'topup-refund',
      now: NOW,
    });
    const cashOrder = await checkout.createOrder(harness.manager, {
      caseId: 'refund-cash',
      userId: USER,
      method: 'cash',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-refund-cash',
      now: NOW,
    });
    await expect(
      refunds.refund(harness.manager, {
        caseId: 'refund-cash',
        userId: USER,
        reason: 'approved complaint',
        actorUserId: ACTOR,
        automatic: true,
        idempotencyKey: 'refund-auto-1',
        now: NOW,
      }),
    ).rejects.toThrow('AUTOMATIC_REFUND_DISABLED_BY_POLICY');

    const cashRefund = await refunds.refund(harness.manager, {
      orderId: cashOrder.order_id,
      caseId: 'refund-cash',
      userId: USER,
      reason: 'approved complaint',
      actorUserId: ACTOR,
      idempotencyKey: 'refund-cash-1',
      now: NOW,
    });
    expect(cashRefund.result).toBe('cash');
    expect((await wallet.balances(harness.manager, USER)).cash_minor).toBe(
      500_000,
    );
    await expect(
      refunds.refund(harness.manager, {
        caseId: 'refund-cash',
        userId: USER,
        reason: 'duplicate refund',
        actorUserId: ACTOR,
        idempotencyKey: 'refund-cash-2',
        now: NOW,
      }),
    ).rejects.toThrow('ORDER_ALREADY_REFUNDED');

    const trialOrder = await checkout.createOrder(harness.manager, {
      caseId: 'refund-trial',
      userId: USER,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-refund-trial',
      now: NOW,
    });
    expect(
      (await trials.ensureQuota(harness.manager, USER, NOW)).remaining_count,
    ).toBe(1);
    const trialRefund = await refunds.refund(harness.manager, {
      orderId: trialOrder.order_id,
      caseId: 'refund-trial',
      userId: USER,
      reason: 'approved complaint trial',
      actorUserId: ACTOR,
      idempotencyKey: 'refund-trial-1',
      now: NOW,
    });
    expect(trialRefund.result).toBe('trial');
    expect(
      (await trials.ensureQuota(harness.manager, USER, NOW)).remaining_count,
    ).toBe(2);

    await policies.change(harness.manager, {
      key: 'refund',
      patch: { automatic_refunds_enabled: true },
      actorUserId: ACTOR,
      reason: 'owner enabled automatic refunds',
      now: NOW,
    });
    await policies.reconfirm(
      harness.manager,
      'refund',
      2,
      ACTOR,
      'second approval for automatic refunds',
      NOW,
    );
    const compensatoryOrder = await checkout.createOrder(harness.manager, {
      caseId: 'refund-auto',
      userId: USER,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'order-refund-auto',
      now: NOW,
    });
    const autoRefund = await refunds.refund(harness.manager, {
      orderId: compensatoryOrder.order_id,
      caseId: 'refund-auto',
      userId: USER,
      reason: 'automatic policy refund',
      actorUserId: ACTOR,
      automatic: true,
      idempotencyKey: 'refund-auto-2',
      now: NOW,
    });
    expect(autoRefund.automatic).toBe(true);
    expect(autoRefund.result).toBe('trial');
  });

  it('keeps the 72h post-closure access window and denies admin/support clinical content', () => {
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: closedCase,
        operation: 'viewer',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }),
    ).toEqual({ allowed: true, reason: 'CASE_SCOPED_VIEWER_GRANT' });
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: closedCase,
        operation: 'viewer',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        accessExpiresAt: new Date(NOW.getTime() - 1),
        now: NOW,
      }),
    ).toEqual({ allowed: false, reason: 'ACCESS_WINDOW_EXPIRED' });
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(ACTOR, UserRole.ADMIN),
        serviceCase: openCase,
        operation: 'viewer',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).reason,
    ).toBe('CLINICAL_CONTENT_ACCESS_DENIED');
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(ACTOR, UserRole.SUPPORT),
        serviceCase: openCase,
        operation: 'download',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).reason,
    ).toBe('CLINICAL_CONTENT_ACCESS_DENIED');
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: openCase,
        operation: 'download',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).reason,
    ).toBe('DIRECT_DOWNLOAD_DISABLED_USE_VIEWER');
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: openCase,
        operation: 'viewer',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).allowed,
    ).toBe(true);
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(USER, UserRole.PATIENT),
        serviceCase: closedCase,
        operation: 'download',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).reason,
    ).toBe('OWNER_PRIVATE_ARCHIVE');
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(USER, UserRole.PATIENT),
        serviceCase: openCase,
        operation: 'viewer',
        mimeType: 'image/webp',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        now: NOW,
      }).reason,
    ).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(
      assertCommerceMedicalFileAccess({
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: openCase,
        operation: 'viewer',
        allowedMimeTypes: FROZEN_DEFAULTS.files.allowed_mime_types,
        downloadDirectDisabled: true,
        grant: { revokedAt: NOW, expiresAt: new Date(NOW.getTime() + 10000) },
        now: NOW,
      }).reason,
    ).toBe('MEDICAL_FILE_GRANT_REVOKED');
  });

  it('fails closed on viewer TTL, then issues and revokes a case-bound grant', async () => {
    await expect(
      files.issueViewerGrant(harness.manager, {
        actor: actor(PROVIDER, UserRole.PHARMACIST),
        serviceCase: openCase,
        caseId: 'file-case-1',
        attachmentId: 'attachment-1',
        mimeType: 'image/png',
        now: NOW,
      }),
    ).rejects.toThrow('VIEWER_TTL_NOT_CONFIGURED');
    await policies.change(harness.manager, {
      key: 'files',
      patch: { viewer_ttl_seconds: 300 },
      actorUserId: ACTOR,
      reason: 'owner configured short-lived viewer grant',
      now: NOW,
    });
    await policies.reconfirm(
      harness.manager,
      'files',
      2,
      ACTOR,
      'second approval for viewer ttl',
      NOW,
    );
    const grant = await files.issueViewerGrant(harness.manager, {
      actor: actor(PROVIDER, UserRole.PHARMACIST),
      serviceCase: openCase,
      caseId: 'file-case-1',
      attachmentId: 'attachment-1',
      mimeType: 'image/png',
      now: NOW,
    });
    expect(grant.mode).toBe('viewer');
    expect(grant.provider_user_id).toBe(PROVIDER);
    expect(
      await files.revokeCaseGrants(harness.manager, 'file-case-1', NOW),
    ).toBe(1);
    expect(harness.all('MedicalFileGrant')[0].revoked_at).toEqual(NOW);
  });

  it('records incidents with ids/alerts/root cause and honest ops summary', async () => {
    const incident = await operations.recordIncident(harness.manager, {
      domain: 'payment',
      severity: 'critical',
      impact: 'gateway_timeout_after_capture',
      owner: 'finance-on-call',
      correlationType: 'order',
      correlationId: '77777777-7777-7777-7777-777777777777',
      now: NOW,
    });
    expect(harness.all('IncidentAction')).toHaveLength(1);
    await expect(
      operations.resolveIncident(harness.manager, {
        incidentId: incident.incident_id,
        actorUserId: ACTOR,
        rootCause: 'x',
        fixVerification: {
          verified: false,
          evidence: 'none',
          testName: 'none',
        },
      }),
    ).rejects.toThrow('ROOT_CAUSE_AND_FIX_VERIFICATION_REQUIRED');
    const resolved = await operations.resolveIncident(harness.manager, {
      incidentId: incident.incident_id,
      actorUserId: ACTOR,
      rootCause: 'worker stopped; restarted and replayed safely',
      fixVerification: {
        verified: true,
        evidence: 'qa/commerce-recovery-evidence.json',
        testName: 'commerce-recovery.spec.ts',
      },
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(resolved.status).toBe('resolved');
    const summary = await operations.summary(harness.manager);
    expect(summary.total_incidents).toBe(1);
    expect(summary.mean_time_to_resolve_ms).toBe(60_000);
    expect(summary.queue_status).toBe('NOT_TESTED_NO_QUEUE_INTROSPECTION');
    expect(summary.backup_health).toBe('NOT_TESTED_NO_BACKUP_SYSTEM');
    expect(summary.restore_test).toBe('NOT_PERFORMED_LOCAL_ONLY');
  });

  it('legacy completion hook is disabled; lifecycle is the single earning source', async () => {
    harness.add('ServiceCase', {
      case_id: 'completed-case',
      owner_user_id: USER,
      patient_user_id: USER,
      assigned_provider_user_id: PROVIDER,
      status: 'completed',
    });
    await checkout.createOrder(harness.manager, {
      caseId: 'completed-case',
      userId: USER,
      method: 'free_trial',
      serviceTypeKey: 'pharmacist',
      idempotencyKey: 'completed-order',
      now: NOW,
    });
    await files
      .issueViewerGrant(harness.manager, {
        actor: actor(USER, UserRole.PATIENT),
        serviceCase: closedCase,
        caseId: 'completed-case',
        attachmentId: 'attachment-completed',
        mimeType: 'image/png',
        now: NOW,
      })
      .catch(() => null);
    const input = {
      caseId: 'completed-case',
      manager: harness.manager,
      actorUserId: ACTOR,
      providerUserId: PROVIDER,
      finalAnswerPresent: true,
      now: NOW,
    };
    await completion.onCaseCompleted(input);
    expect(harness.all('ProviderEarning')).toHaveLength(0);
    await completion.onCaseCompleted(input);
    expect(harness.all('ProviderEarning')).toHaveLength(0);

    harness.add('ServiceCase', {
      case_id: 'legacy-case',
      owner_user_id: USER,
      patient_user_id: USER,
      assigned_provider_user_id: PROVIDER,
      status: 'completed',
    });
    await expect(
      completion.onCaseCompleted({ ...input, caseId: 'legacy-case' }),
    ).resolves.toBeUndefined();
    expect(harness.all('OperationsIncident')).toHaveLength(0);
    expect(harness.all('ProviderEarning')).toHaveLength(0);
  });
});
