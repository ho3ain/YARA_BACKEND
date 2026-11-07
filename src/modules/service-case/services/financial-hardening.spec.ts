import { ConflictException } from '@nestjs/common';

import { createInMemoryHarness } from '../testing/in-memory-data-source';
import { FinancialLedgerService } from './financial-ledger.service';
import {
  FINANCIAL_TRANSITIONS,
  assertFinancialTransition,
} from './financial-state-machine.service';

describe('Financial state machine + immutable ledger', () => {
  it('defines a closed, acyclic financial vocabulary', () => {
    expect(FINANCIAL_TRANSITIONS.length).toBeGreaterThan(10);
    expect(
      FINANCIAL_TRANSITIONS.every(
        (rule) => rule.from !== rule.to || rule.event === 'refund.partial',
      ),
    ).toBe(true);
    expect(
      FINANCIAL_TRANSITIONS.some(
        (rule) => rule.from === 'refunded' && rule.to !== 'refunded',
      ),
    ).toBe(false);
  });

  it('rejects invalid and terminal rollbacks', () => {
    expect(() =>
      assertFinancialTransition('succeeded', 'initiated', 'system'),
    ).toThrow(ConflictException);
    expect(() =>
      assertFinancialTransition('failed', 'succeeded', 'system'),
    ).toThrow(ConflictException);
    expect(() =>
      assertFinancialTransition('refunded', 'succeeded', 'admin'),
    ).toThrow(ConflictException);
    expect(() =>
      assertFinancialTransition('pending', 'succeeded', 'admin'),
    ).toThrow(ConflictException);
    expect(() =>
      assertFinancialTransition(
        'reconciliation_required',
        'succeeded',
        'admin',
      ),
    ).not.toThrow();
  });

  it('records append-only ledger events and deduplicates replays', async () => {
    const harness = createInMemoryHarness();
    const ledger = new FinancialLedgerService();
    const input = {
      manager: harness.manager,
      caseId: 'case-1',
      paymentId: 'payment-1',
      eventType: 'payment.succeeded',
      fromStatus: 'initiated',
      toStatus: 'succeeded',
      amountMinor: 250000,
      currency: 'IRR',
      gateway: 'test-gateway',
      transactionReference: 'TXN-1',
      actorUserId: 'patient-1',
      metadata: { case_id: 'case-1' },
    };
    const first = await ledger.record(input);
    const replay = await ledger.record(input);
    expect(replay.event_id).toBe(first.event_id);
    expect(harness.repository('FinancialEvent')).toHaveLength(1);
    const rows = await ledger.list(harness.manager, 'payment-1');
    expect(rows).toHaveLength(1);
    expect(rows[0].to_status).toBe('succeeded');
    expect(JSON.stringify(rows[0].metadata)).not.toContain('question');
  });
});
