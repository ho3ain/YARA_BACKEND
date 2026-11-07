import { ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { FinancialEvent } from '../entities/hardening.entity';
import { isUniqueViolation, safeMetadata, scopedKey } from './helpers';

export interface LedgerInput {
  manager: EntityManager;
  caseId: string;
  paymentId: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string;
  amountMinor: number;
  currency: string;
  gateway: string;
  transactionReference: string | null;
  actorUserId: string;
  correlationId?: string | null;
  refundId?: string | null;
  dedupeKey?: string;
  metadata?: Record<string, unknown>;
}

/** Append-only ledger; financial successes are never silently overwritten. */
@Injectable()
export class FinancialLedgerService {
  async record(input: LedgerInput): Promise<FinancialEvent> {
    const repo = input.manager.getRepository(FinancialEvent);
    const dedupeKey =
      input.dedupeKey ??
      scopedKey([
        input.paymentId,
        input.eventType,
        input.fromStatus,
        input.toStatus,
        input.transactionReference,
      ]);
    const row = repo.create({
      event_seq: null,
      dedupe_key: dedupeKey,
      case_id: input.caseId,
      payment_id: input.paymentId,
      refund_id: input.refundId ?? null,
      event_type: input.eventType,
      from_status: input.fromStatus,
      to_status: input.toStatus,
      amount_minor: input.amountMinor,
      currency: input.currency,
      gateway: input.gateway,
      transaction_reference: input.transactionReference,
      actor_user_id: input.actorUserId,
      correlation_id: input.correlationId ?? null,
      metadata: safeMetadata(input.metadata ?? {}),
    });
    try {
      return await repo.save(row);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const existing = await repo.findOne({ where: { dedupe_key: dedupeKey } });
      if (!existing)
        throw new ConflictException('LEDGER_DEDUPLICATION_CONFLICT');
      return existing;
    }
  }

  async list(
    manager: EntityManager,
    paymentId: string,
  ): Promise<FinancialEvent[]> {
    return manager.getRepository(FinancialEvent).find({
      where: { payment_id: paymentId },
      order: { created_at: 'ASC' },
    });
  }
}
