import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import {
  BALANCE_TYPES,
  COMMERCE_CURRENCY,
  type BalanceType,
} from '../constants';
import { UserWallet, WalletLedgerEntry } from '../entities/commerce.entity';
import { isUniqueViolation } from './helpers';

export interface LedgerMovementInput {
  userId: string;
  balanceType: BalanceType;
  amountMinor: number;
  direction: 'credit' | 'debit';
  reason: string;
  referenceType: string;
  referenceId: string | null;
  idempotencyKey: string;
  policySnapshot: Record<string, unknown>;
  now?: Date;
}

export interface WalletBalances {
  cash_minor: number;
  compensatory_minor: number;
  free_trial: number;
  pro_quota: number;
  currency: string;
}

/** §5 + §12 + §14: separated balances, Ledger as source of truth, no withdrawal. */
@Injectable()
export class WalletService {
  private wallets(manager: EntityManager): Repository<UserWallet> {
    return manager.getRepository(UserWallet);
  }

  private ledger(manager: EntityManager): Repository<WalletLedgerEntry> {
    return manager.getRepository(WalletLedgerEntry);
  }

  async ensure(
    manager: EntityManager,
    userId: string,
    currency: string = COMMERCE_CURRENCY,
  ): Promise<UserWallet> {
    const existing = await this.wallets(manager).findOne({
      where: { user_id: userId },
    });
    if (existing) return existing;
    try {
      return await this.wallets(manager).save({
        user_id: userId,
        cash_minor: 0,
        compensatory_minor: 0,
        currency,
        updated_at: null,
      } as UserWallet);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.wallets(manager).findOne({
        where: { user_id: userId },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  async balances(
    manager: EntityManager,
    userId: string,
    freeTrial = 0,
    proQuota = 0,
  ): Promise<WalletBalances> {
    const wallet = await this.ensure(manager, userId);
    return {
      cash_minor: wallet.cash_minor,
      compensatory_minor: wallet.compensatory_minor,
      free_trial: freeTrial,
      pro_quota: proQuota,
      currency: wallet.currency,
    };
  }

  async move(
    manager: EntityManager,
    input: LedgerMovementInput,
  ): Promise<WalletLedgerEntry> {
    if (!BALANCE_TYPES.includes(input.balanceType)) {
      throw new BadRequestException('BALANCE_TYPE_NOT_SUPPORTED');
    }
    if (
      !Number.isSafeInteger(input.amountMinor) ||
      input.amountMinor <= 0
    ) {
      throw new BadRequestException('LEDGER_AMOUNT_INVALID');
    }
    if (!input.idempotencyKey || input.idempotencyKey.length < 3) {
      throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    }
    if (!input.reason || input.reason.trim().length < 3) {
      throw new BadRequestException('LEDGER_REASON_REQUIRED');
    }
    const existing = await this.ledger(manager).findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (existing) return existing;

    // Ensure wallet row exists first
    await this.ensure(manager, input.userId);

    // Acquire row-level pessimistic write lock (SELECT ... FOR UPDATE) to eliminate race conditions
    let wallet = await this.wallets(manager)
      .createQueryBuilder('w')
      .setLock('pessimistic_write')
      .where('w.user_id = :userId', { userId: input.userId })
      .getOne();

    if (!wallet) {
      wallet = await this.ensure(manager, input.userId);
    }

    const field =
      input.balanceType === 'cash' ? 'cash_minor' : 'compensatory_minor';
    const current = Number(wallet[field]);
    if (input.direction === 'debit' && current < input.amountMinor) {
      throw new ConflictException({
        error_code: 'INSUFFICIENT_WALLET_BALANCE',
        required_amount_minor: input.amountMinor,
        available_balance_minor: current,
        deficit_minor: input.amountMinor - current,
        message: 'موجودی کیف پول برای انجام این تراکنش کافی نیست.',
      });
    }
    wallet[field] =
      input.direction === 'credit'
        ? current + input.amountMinor
        : current - input.amountMinor;
    wallet.updated_at = input.now ?? new Date();
    await this.wallets(manager).save(wallet);

    try {
      return await this.ledger(manager).save({
        wallet_id: wallet.wallet_id,
        user_id: input.userId,
        balance_type: input.balanceType,
        direction: input.direction,
        amount_minor: input.amountMinor,
        reason: input.reason,
        reference_type: input.referenceType,
        reference_id: input.referenceId,
        idempotency_key: input.idempotencyKey,
        policy_snapshot: input.policySnapshot,
      } as WalletLedgerEntry);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.ledger(manager).findOne({
        where: { idempotency_key: input.idempotencyKey },
      });
      if (!winner) throw error;
      return winner;
    }
  }

  /** §12: ordinary cash withdrawal stays blocked until legal approval. */
  assertWithdrawalBlocked(): never {
    throw new ForbiddenException(
      'WALLET_WITHDRAWAL_BLOCKED_LEGAL_REVIEW: no legal approval recorded',
    );
  }

  /** §12: no peer-to-peer transfer, no interest. */
  assertTransferBlocked(): never {
    throw new ForbiddenException('WALLET_TRANSFER_NOT_SUPPORTED');
  }

  async ledgerHistory(
    manager: EntityManager,
    userId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ items: WalletLedgerEntry[]; total: number }> {
    const [items, total] = await this.ledger(manager).findAndCount({
      where: { user_id: userId },
      order: { created_at: 'DESC' },
      take: limit,
      skip: offset,
    });
    return { items, total };
  }
}
