import { ConflictException, Injectable } from '@nestjs/common';

import type { CasePaymentStatus } from '../entities/financial.entity';

export const FINANCIAL_TRANSITIONS: ReadonlyArray<{
  from: CasePaymentStatus;
  to: CasePaymentStatus;
  event: string;
  actor: 'patient' | 'system' | 'admin' | 'worker';
}> = [
  {
    from: 'initiated',
    to: 'pending',
    event: 'payment.pending',
    actor: 'system',
  },
  {
    from: 'initiated',
    to: 'reconciliation_required',
    event: 'payment.reconciliation_required',
    actor: 'system',
  },
  {
    from: 'initiated',
    to: 'succeeded',
    event: 'payment.succeeded',
    actor: 'system',
  },
  { from: 'initiated', to: 'failed', event: 'payment.failed', actor: 'system' },
  {
    from: 'initiated',
    to: 'expired',
    event: 'payment.expired',
    actor: 'worker',
  },
  {
    from: 'pending',
    to: 'succeeded',
    event: 'payment.succeeded',
    actor: 'system',
  },
  { from: 'pending', to: 'failed', event: 'payment.failed', actor: 'system' },
  { from: 'pending', to: 'expired', event: 'payment.expired', actor: 'worker' },
  {
    from: 'pending',
    to: 'reconciliation_required',
    event: 'payment.reconciliation_required',
    actor: 'worker',
  },
  {
    from: 'reconciliation_required',
    to: 'succeeded',
    event: 'payment.reconciled',
    actor: 'admin',
  },
  {
    from: 'reconciliation_required',
    to: 'failed',
    event: 'payment.reconciliation_failed',
    actor: 'admin',
  },
  {
    from: 'reconciliation_required',
    to: 'expired',
    event: 'payment.expired',
    actor: 'worker',
  },
  {
    from: 'succeeded',
    to: 'partially_refunded',
    event: 'refund.partial',
    actor: 'admin',
  },
  {
    from: 'succeeded',
    to: 'refunded',
    event: 'refund.completed',
    actor: 'admin',
  },
  {
    from: 'partially_refunded',
    to: 'partially_refunded',
    event: 'refund.partial',
    actor: 'admin',
  },
  {
    from: 'partially_refunded',
    to: 'refunded',
    event: 'refund.completed',
    actor: 'admin',
  },
];

export function assertFinancialTransition(
  from: CasePaymentStatus,
  to: CasePaymentStatus,
  actor: 'patient' | 'system' | 'admin' | 'worker',
): void {
  if (from === to) return;
  const allowed = FINANCIAL_TRANSITIONS.some(
    (rule) => rule.from === from && rule.to === to && rule.actor === actor,
  );
  if (!allowed) {
    throw new ConflictException(
      `INVALID_FINANCIAL_TRANSITION: ${from} -> ${to} by ${actor}`,
    );
  }
}

@Injectable()
export class FinancialStateMachineService {}
