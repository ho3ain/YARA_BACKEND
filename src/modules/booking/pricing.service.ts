import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import {
  scheduleDiscountAmountMinor,
  scheduleDiscountRuleMatches,
} from './scheduleDiscount';
import {
  applyBps,
  assertMinorUnits,
  isEffectivePolicy,
} from './booking.constants';

/**
 * Immutable pricing snapshot builder (§7).
 *
 * Order: base price -> Pro benefit -> promotion -> final amount.
 * Pro discount and promotion NEVER stack unless the active Pro policy
 * explicitly allows stacking. Commission is derived from the catalog
 * `PricingConfig` split; when the split is undecided the snapshot records
 * `share_decision_pending: true` and commission stays 0 — no value is
 * invented (mirrors the Phase 3 `share_decision_pending` posture).
 */
@Injectable()
export class PricingService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async buildSnapshot(input: {
    patientUserId: string;
    providerUserId: string;
    serviceTypeKey: string;
    promotionCode?: string | null;
    slotId?: string | null;
    now?: Date;
  }): Promise<{
    baseAmountMinor: number;
    scheduleDiscountMinor: number;
    proDiscountMinor: number;
    promotionDiscountMinor: number;
    finalAmountMinor: number;
    currency: string;
    pricingConfigId: string | null;
    pricingVersion: number | null;
    commissionBps: number;
    commissionMinor: number;
    providerShareMinor: number;
    shareDecisionPending: boolean;
    snapshot: Record<string, unknown>;
  }> {
    const now = input.now ?? new Date();
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT pc.pricing_config_id, pc.amount_minor, pc.currency,
              pc.commission_bps, pc.provider_share_minor, pc.platform_share_minor,
              pc.version
       FROM service_case.pricing_configs pc
       JOIN service_case.service_types st
         ON st.service_type_id = pc.service_type_id
       WHERE st.key = $1
         AND st.active = true
         AND st.approval_status = 'product_approved'
         AND pc.active = true
         AND pc.validation_status = 'validated'
         AND pc.approval_status = 'product_approved'
         AND (pc.effective_from IS NULL OR pc.effective_from <= $2)
       ORDER BY pc.version DESC
       LIMIT 1`,
      [input.serviceTypeKey, now.toISOString()],
    );

    if (rows.length === 0) {
      throw new ConflictException(
        'PRICING_NOT_CONFIGURED: no active approved pricing for this service',
      );
    }
    const cfg = rows[0];
    const baseAmountMinor = assertMinorUnits(
      Number(cfg.amount_minor),
      'base_amount_minor',
    );
    const currency: string = (cfg.currency as string | null) ?? 'IRR';

    // ── Slot / Schedule Time Discount ────────────────────────────────────
    let scheduleDiscountMinor = 0;
    let scheduleDiscountBadge: string | null = null;
    if (input.slotId) {
      // A pricing configuration error must not silently turn into an
      // undiscounted charge. Migrations own the optional discount table; a
      // missing table or failed query is therefore surfaced to the caller.
      const slotRows = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT s.starts_at, op.timezone AS provider_timezone
         FROM care_matching.provider_availability_slots s
         LEFT JOIN care_matching.provider_operational_profiles op
           ON op.user_id = s.provider_user_id
         WHERE s.slot_id = $1
         LIMIT 1`,
        [input.slotId],
      );
      if (slotRows.length > 0 && slotRows[0].starts_at) {
        const providerTimezone =
          typeof slotRows[0].provider_timezone === 'string' &&
          slotRows[0].provider_timezone
            ? slotRows[0].provider_timezone
            : 'Asia/Tehran';
        const slotStartsAt = new Date(slotRows[0].starts_at as string);
        const rules = await this.dataSource.query<Record<string, unknown>[]>(
          `SELECT discount_type, value_bps, amount_minor, badge_label,
                  days_of_week, start_time, end_time, starts_at, ends_at
           FROM booking.schedule_discount_rules
           WHERE active = true
             AND (provider_user_id IS NULL OR provider_user_id = $1)`,
          [input.providerUserId],
        );
        for (const rule of rules) {
          // Keep availability and snapshot pricing on the same slot-time
          // matcher, including provider-local weekdays and validity bounds.
          if (!scheduleDiscountRuleMatches(rule, slotStartsAt, providerTimezone)) {
            continue;
          }

          const discountAmount = scheduleDiscountAmountMinor(
            rule,
            baseAmountMinor,
          );
          if (discountAmount === null) continue;
          scheduleDiscountMinor = discountAmount;
          if (String(rule.discount_type ?? 'PERCENTAGE').toUpperCase() === 'PERCENTAGE') {
            const bps = Number(rule.value_bps);
            scheduleDiscountBadge = (rule.badge_label as string) || `تخفیف ${Math.round(bps / 100)}٪`;
          } else {
            scheduleDiscountBadge = (rule.badge_label as string) || `تخفیف`;
          }
          break;
        }
      }
    }

    const netAfterScheduleDiscount = Math.max(0, baseAmountMinor - scheduleDiscountMinor);

    // ── Pro benefit ──────────────────────────────────────────────────────
    const proPolicy = await this.activeProPolicy();
    let proDiscountMinor = 0;
    let proActive = false;
    if (proPolicy && proPolicy.enabled && proPolicy.discount_bps > 0) {
      const hasPro = await this.hasActiveProSubscription(
        input.patientUserId,
        now,
      );
      if (hasPro) {
        proDiscountMinor = applyBps(netAfterScheduleDiscount, proPolicy.discount_bps);
        proActive = true;
      }
    }

    // ── Promotion ────────────────────────────────────────────────────────
    let promotionDiscountMinor = 0;
    let promotion: {
      code: string;
      promotion_type: string;
      value_bps: number | null;
      amount_minor: number | null;
    } | null = null;
    if (input.promotionCode) {
      promotion = await this.validatePromotion(input.promotionCode, now);
      if (promotion.promotion_type === 'PERCENTAGE') {
        promotionDiscountMinor = applyBps(
          netAfterScheduleDiscount - proDiscountMinor,
          promotion.value_bps ?? 0,
        );
      } else {
        promotionDiscountMinor = Math.min(
          netAfterScheduleDiscount - proDiscountMinor,
          Number(promotion.amount_minor ?? 0),
        );
      }
    }

    // ── Stacking rule ────────────────────────────────────────────────────
    const stacking = proPolicy?.stacking ?? 'none';
    if (proActive && promotion && stacking === 'none') {
      throw new ConflictException(
        'PROMOTION_PRO_STACKING_NOT_ALLOWED: Pro benefit and promotion cannot be combined under the active policy',
      );
    }

    const finalAmountMinor = Math.max(
      0,
      netAfterScheduleDiscount - proDiscountMinor - promotionDiscountMinor,
    );

    // ── Commission (derived, never invented) ─────────────────────────────
    const commissionBps = Number(cfg.commission_bps ?? 0);
    const shareDecisionPending =
      cfg.provider_share_minor === null || cfg.platform_share_minor === null;
    let commissionMinor = 0;
    let providerShareMinor = finalAmountMinor;
    if (!shareDecisionPending) {
      commissionMinor = applyBps(finalAmountMinor, commissionBps);
      providerShareMinor = finalAmountMinor - commissionMinor;
    }

    const snapshot: Record<string, unknown> = {
      service_type_key: input.serviceTypeKey,
      base_amount_minor: baseAmountMinor,
      schedule_discount_minor: scheduleDiscountMinor,
      schedule_discount_badge: scheduleDiscountBadge,
      pro_discount_minor: proDiscountMinor,
      pro_active: proActive,
      pro_policy_version: proPolicy?.version ?? null,
      promotion_code: promotion?.code ?? null,
      promotion_discount_minor: promotionDiscountMinor,
      final_amount_minor: finalAmountMinor,
      currency,
      pricing_config_id: cfg.pricing_config_id,
      pricing_version: Number(cfg.version),
      commission_bps: commissionBps,
      commission_minor: commissionMinor,
      provider_share_minor: providerShareMinor,
      share_decision_pending: shareDecisionPending,
      computed_at: now.toISOString(),
    };

    return {
      baseAmountMinor,
      scheduleDiscountMinor,
      proDiscountMinor,
      promotionDiscountMinor,
      finalAmountMinor,
      currency,
      pricingConfigId: cfg.pricing_config_id as string,
      pricingVersion: Number(cfg.version),
      commissionBps,
      commissionMinor,
      providerShareMinor,
      shareDecisionPending,
      snapshot,
    };
  }

  private async activeProPolicy(): Promise<{
    version: number;
    discount_bps: number;
    stacking: 'none' | 'pro_first' | 'promotion_first';
    enabled: boolean;
  } | null> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT version, discount_bps, stacking, enabled, active,
              validation_status, approval_status, effective_from
       FROM booking.pro_benefit_policies
       WHERE active = true
       ORDER BY version DESC
       LIMIT 1`,
    );
    if (rows.length === 0) return null;
    const row = rows[0];
    if (
      !isEffectivePolicy({
        active: row.active as boolean,
        validation_status: row.validation_status as string,
        approval_status: row.approval_status as string,
        effective_from: row.effective_from
          ? new Date(row.effective_from as string)
          : null,
      })
    ) {
      return null;
    }
    return {
      version: Number(row.version),
      discount_bps: Number(row.discount_bps),
      stacking: row.stacking as 'none' | 'pro_first' | 'promotion_first',
      enabled: row.enabled as boolean,
    };
  }

  private async hasActiveProSubscription(
    patientUserId: string,
    now: Date,
  ): Promise<boolean> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT 1
       FROM consultation_commerce.user_subscriptions
       WHERE user_id = $1
         AND status IN ('active', 'grace')
         AND (ends_at IS NULL OR ends_at > $2)
       LIMIT 1`,
      [patientUserId, now.toISOString()],
    );
    return rows.length > 0;
  }

  private async validatePromotion(
    code: string,
    now: Date,
  ): Promise<{
    code: string;
    promotion_type: string;
    value_bps: number | null;
    amount_minor: number | null;
  }> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT code, promotion_type, value_bps, amount_minor, max_uses,
              used_count, starts_at, ends_at, active, approval_status
       FROM booking.promotions
       WHERE code = $1
       LIMIT 1`,
      [code],
    );
    if (rows.length === 0) {
      throw new ConflictException('PROMOTION_NOT_FOUND');
    }
    const p = rows[0];
    if (p.active !== true) {
      throw new ConflictException('PROMOTION_NOT_ACTIVE');
    }
    if (p.approval_status !== 'product_approved') {
      throw new ConflictException('PROMOTION_NOT_APPROVED');
    }
    if (
      p.starts_at &&
      new Date(p.starts_at as string).getTime() > now.getTime()
    ) {
      throw new ConflictException('PROMOTION_NOT_STARTED');
    }
    if (p.ends_at && new Date(p.ends_at as string).getTime() < now.getTime()) {
      throw new ConflictException('PROMOTION_EXPIRED');
    }
    if (p.max_uses !== null && Number(p.used_count) >= Number(p.max_uses)) {
      throw new ConflictException('PROMOTION_USAGE_EXHAUSTED');
    }
    return {
      code: p.code as string,
      promotion_type: p.promotion_type as string,
      value_bps: p.value_bps === null ? null : Number(p.value_bps),
      amount_minor: p.amount_minor === null ? null : Number(p.amount_minor),
    };
  }

  /** Consume one promotion use inside the caller's transaction. */
  async consumePromotionUse(
    code: string,
    manager: {
      query: <T>(sql: string, params?: unknown[]) => Promise<T>;
    },
  ): Promise<void> {
    await manager.query<Record<string, unknown>[]>(
      `UPDATE booking.promotions
       SET used_count = used_count + 1, updated_at = now()
       WHERE code = $1 AND active = true
         AND (max_uses IS NULL OR used_count < max_uses)`,
      [code],
    );
  }
}
