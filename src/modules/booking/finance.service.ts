import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  BOOKING_OPS_SERVICE,
  assertPayoutTransition,
} from './booking.constants';

/**
 * Commission + provider payout + reconciliation (§8).
 * Commission is derived from the immutable pricing snapshot; payout follows
 * the manual-bank-transfer mode with an appeal window. All transitions are
 * guarded and audited via provider_payouts rows + booking_events.
 */
@Injectable()
export class FinanceService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private async withBookingOps<T>(
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.rls_service', $1, true)`,
        [BOOKING_OPS_SERVICE],
      );
      return fn(manager);
    });
  }

  /**
   * Create the commission row for a captured payment (idempotent per booking).
   * Called after payment capture; safe to retry.
   */
  async ensureCommission(input: {
    bookingId: string;
    intentId: string;
  }): Promise<{ commission_id: string; replayed: boolean }> {
    return this.withBookingOps(async (manager) => {
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT commission_id FROM booking.platform_commissions WHERE booking_id = $1 LIMIT 1`,
        [input.bookingId],
      );
      if (existing.length > 0) {
        return {
          commission_id: existing[0].commission_id as string,
          replayed: true,
        };
      }
      const bookingRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings WHERE booking_id = $1`,
        [input.bookingId],
      );
      if (bookingRows.length === 0) {
        throw new NotFoundException('BOOKING_NOT_FOUND');
      }
      const booking = bookingRows[0];
      const snapshot = (booking.pricing_snapshot ?? {}) as Record<
        string,
        unknown
      >;
      const commissionMinor = Number(snapshot.commission_minor ?? 0);
      const providerShareMinor = Number(snapshot.provider_share_minor ?? 0);
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.platform_commissions
           (booking_id, intent_id, provider_user_id, amount_minor,
            provider_share_minor, currency, commission_bps,
            share_decision_pending, rule_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING commission_id`,
        [
          input.bookingId,
          input.intentId,
          booking.provider_user_id,
          commissionMinor,
          providerShareMinor,
          String((snapshot.currency as string | undefined) ?? 'IRR'),
          Number(snapshot.commission_bps ?? 0),
          Boolean(snapshot.share_decision_pending ?? true),
          JSON.stringify(snapshot),
        ],
      );
      return {
        commission_id: rows[0].commission_id as string,
        replayed: false,
      };
    });
  }

  /**
   * Create a payout for a completed booking (idempotent per booking).
   * Amount = provider share from the snapshot (never recomputed).
   */
  async ensurePayout(input: { bookingId: string }): Promise<{
    payout_id: string;
    status: string;
    replayed: boolean;
  }> {
    return this.withBookingOps(async (manager) => {
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT payout_id, status FROM booking.provider_payouts WHERE booking_id = $1 LIMIT 1`,
        [input.bookingId],
      );
      if (existing.length > 0) {
        return {
          payout_id: existing[0].payout_id as string,
          status: existing[0].status as string,
          replayed: true,
        };
      }
      const bookingRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings WHERE booking_id = $1`,
        [input.bookingId],
      );
      if (bookingRows.length === 0) {
        throw new NotFoundException('BOOKING_NOT_FOUND');
      }
      const booking = bookingRows[0];
      if (booking.status !== 'COMPLETED') {
        throw new ConflictException(
          `PAYOUT_REQUIRES_COMPLETED_BOOKING: ${booking.status as string}`,
        );
      }
      const snapshot = (booking.pricing_snapshot ?? {}) as Record<
        string,
        unknown
      >;
      const amountMinor = Number(snapshot.provider_share_minor ?? 0);
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.provider_payouts
           (booking_id, provider_user_id, amount_minor, currency, status,
            idempotency_key, policy_snapshot)
         VALUES ($1, $2, $3, $4, 'PENDING', $5, $6)
         RETURNING payout_id, status`,
        [
          input.bookingId,
          booking.provider_user_id,
          amountMinor,
          String((snapshot.currency as string | undefined) ?? 'IRR'),
          `payout:${input.bookingId}`,
          JSON.stringify(snapshot),
        ],
      );
      return {
        payout_id: rows[0].payout_id as string,
        status: rows[0].status as string,
        replayed: false,
      };
    });
  }

  /** Mark payouts eligible when the appeal window has passed. */
  async sweepEligiblePayouts(limit = 100): Promise<{ eligible: number }> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT p.* FROM booking.provider_payouts p
         JOIN booking.bookings b ON b.booking_id = p.booking_id
         WHERE p.status = 'PENDING'
           AND b.status = 'COMPLETED'
           AND b.completed_at IS NOT NULL
           AND b.completed_at <= now() - interval '72 hours'
         ORDER BY b.completed_at ASC
         LIMIT $1
         FOR UPDATE OF p SKIP LOCKED`,
        [limit],
      );
      let eligible = 0;
      for (const payout of rows) {
        assertPayoutTransition(payout.status as never, 'ELIGIBLE', 'system');
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.provider_payouts
           SET status = 'ELIGIBLE', updated_at = now()
           WHERE payout_id = $1`,
          [payout.payout_id],
        );
        eligible += 1;
      }
      return { eligible };
    });
  }

  /** Admin: begin processing a payout (manual bank transfer). */
  async processPayout(input: {
    payoutId: string;
    actorUserId: string;
  }): Promise<{ payout_id: string; status: string }> {
    return this.withBookingOps(async (manager) => {
      const payout = await this.loadPayout(manager, input.payoutId, true);
      assertPayoutTransition(payout.status as never, 'PROCESSING', 'admin');
      const rows = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.provider_payouts
         SET status = 'PROCESSING', updated_at = now()
         WHERE payout_id = $1
         RETURNING payout_id, status`,
        [input.payoutId],
      );
      return {
        payout_id: rows[0].payout_id as string,
        status: rows[0].status as string,
      };
    });
  }

  /** Admin: confirm a payout as paid (reconciliation). */
  async confirmPayout(input: {
    payoutId: string;
    actorUserId: string;
    paymentReference: string;
    reason: string;
  }): Promise<{ payout_id: string; status: string }> {
    return this.withBookingOps(async (manager) => {
      const payout = await this.loadPayout(manager, input.payoutId, true);
      assertPayoutTransition(payout.status as never, 'PAID', 'admin');
      const rows = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.provider_payouts
         SET status = 'PAID', payment_reference = $2, confirmed_by = $3,
             confirmed_at = now(), paid_at = now(), updated_at = now()
         WHERE payout_id = $1
         RETURNING payout_id, status`,
        [input.payoutId, input.paymentReference, input.actorUserId],
      );
      await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.booking_events
           (booking_id, event_type, from_status, to_status, actor_user_id,
            actor_role, reason_code, metadata)
         VALUES ($1, 'payout.completed', 'PROCESSING', 'PAID', $2, 'admin', $3, $4)`,
        [
          payout.booking_id,
          input.actorUserId,
          input.reason,
          JSON.stringify({
            payout_id: input.payoutId,
            payment_reference: input.paymentReference,
          }),
        ],
      );
      return {
        payout_id: rows[0].payout_id as string,
        status: rows[0].status as string,
      };
    });
  }

  /** Admin: release a payout hold (appeal resolved / review passed). */
  async releasePayoutHold(input: {
    payoutId: string;
    actorUserId: string;
    reason: string;
  }): Promise<{ payout_id: string; status: string }> {
    return this.withBookingOps(async (manager) => {
      const payout = await this.loadPayout(manager, input.payoutId, true);
      assertPayoutTransition(payout.status as never, 'ELIGIBLE', 'system');
      const rows = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.provider_payouts
         SET status = 'ELIGIBLE', hold_reason = NULL, updated_at = now()
         WHERE payout_id = $1
         RETURNING payout_id, status`,
        [input.payoutId],
      );
      await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.booking_events
           (booking_id, event_type, from_status, to_status, actor_user_id,
            actor_role, reason_code, metadata)
         VALUES ($1, 'payout.eligible', 'ON_HOLD', 'ELIGIBLE', $2, 'admin', $3, $4)`,
        [
          payout.booking_id,
          input.actorUserId,
          input.reason,
          JSON.stringify({ payout_id: input.payoutId }),
        ],
      );
      return {
        payout_id: rows[0].payout_id as string,
        status: rows[0].status as string,
      };
    });
  }

  async listPayouts(input: {
    status?: string;
    providerUserId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total FROM booking.provider_payouts
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR provider_user_id::text = $2)`,
        [input.status ?? null, input.providerUserId ?? null],
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.provider_payouts
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR provider_user_id::text = $2)
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4`,
        [
          input.status ?? null,
          input.providerUserId ?? null,
          input.limit,
          input.offset,
        ],
      );
      return { items: rows, total: totalRows[0].total as number };
    });
  }

  async listCommissions(input: {
    providerUserId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total FROM booking.platform_commissions
         WHERE ($1::text IS NULL OR provider_user_id::text = $1)`,
        [input.providerUserId ?? null],
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.platform_commissions
         WHERE ($1::text IS NULL OR provider_user_id::text = $1)
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [input.providerUserId ?? null, input.limit, input.offset],
      );
      return { items: rows, total: totalRows[0].total as number };
    });
  }

  private async loadPayout(
    manager: EntityManager,
    payoutId: string,
    forUpdate = false,
  ): Promise<Record<string, unknown>> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.provider_payouts WHERE payout_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [payoutId],
    );
    if (rows.length === 0) {
      throw new NotFoundException('PAYOUT_NOT_FOUND');
    }
    return rows[0];
  }
}

export { ForbiddenException };
