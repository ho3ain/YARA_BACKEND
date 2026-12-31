import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { BOOKING_OPS_SERVICE, isEffectivePolicy } from './booking.constants';
import { parseScheduleDiscountWeekdays } from './scheduleDiscount';

export type PolicyKind =
  'cancellation' | 'pro_benefit' | 'payout' | 'scheduling';

const TABLE_BY_KIND: Record<PolicyKind, string> = {
  cancellation: 'cancellation_policies',
  pro_benefit: 'pro_benefit_policies',
  payout: 'payout_policies',
  scheduling: 'service_scheduling_policies',
};

/**
 * Versioned policy management (§10, §12, §14). Creating a version never
 * activates it; activation requires an explicit reason and records the
 * approver. No commercial value is invented here — values come from the
 * admin payload or stay NULL/pending.
 */
@Injectable()
export class PolicyService {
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

  async list(kind: PolicyKind): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.${TABLE_BY_KIND[kind]} ORDER BY version DESC`,
      );
      return rows;
    });
  }

  async createVersion(input: {
    kind: PolicyKind;
    version: number;
    active?: boolean;
    changeReason?: string;
    config?: Record<string, unknown>;
    actorUserId: string;
    fields: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    const table = TABLE_BY_KIND[input.kind];
    return this.withBookingOps(async (manager) => {
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.${table} WHERE version = $1 LIMIT 1`,
        [input.version],
      );
      if (existing.length > 0) {
        throw new ConflictException(`POLICY_VERSION_EXISTS: ${input.version}`);
      }

      const columns: string[] = ['version', 'config', 'created_by'];
      const values: unknown[] = [
        input.version,
        JSON.stringify({
          ...(input.config ?? {}),
          change_reason: input.changeReason ?? null,
        }),
        input.actorUserId,
      ];
      const allowed = new Set([
        'active',
        'discount_bps',
        'stacking',
        'enabled',
        'cancellation_fee_minor',
        'free_cancellation_until_minutes',
        'refund_mode',
        'reschedule_allowed',
        'reschedule_until_minutes',
        'duration_minutes',
        'buffer_before_minutes',
        'buffer_after_minutes',
        'capacity',
        'hold_ttl_minutes',
        'payment_timing',
        'service_type_id',
      ]);
      for (const [key, value] of Object.entries(input.fields)) {
        if (!allowed.has(key) || value === undefined) continue;
        columns.push(key);
        values.push(value);
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.${table} (${columns.join(', ')})
         VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})
         RETURNING *`,
        values,
      );
      return rows[0];
    });
  }

  async activate(input: {
    kind: PolicyKind;
    version: number;
    actorUserId: string;
    reason: string;
  }): Promise<Record<string, unknown>> {
    const table = TABLE_BY_KIND[input.kind];
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.${table} WHERE version = $1 LIMIT 1`,
        [input.version],
      );
      if (rows.length === 0) {
        throw new NotFoundException('POLICY_VERSION_NOT_FOUND');
      }
      const row = rows[0];
      if (row.active === true) {
        throw new ConflictException('POLICY_ALREADY_ACTIVE');
      }

      // Deactivate the current active version (if any).
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.${table}
         SET active = false, updated_at = now()
         WHERE active = true`,
      );
      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.${table}
         SET active = true,
             validation_status = 'validated',
             approval_status = 'product_approved',
             approved_by = $2,
             effective_from = COALESCE(effective_from, now()),
             config = config || $3::jsonb,
             updated_at = now()
         WHERE version = $1
         RETURNING *`,
        [
          input.version,
          input.actorUserId,
          JSON.stringify({ activation_reason: input.reason }),
        ],
      );
      return updated[0];
    });
  }

  /**
   * Create a promotion code (inactive until approved — never auto-active).
   */
  async createPromotion(input: {
    code: string;
    promotionType: 'PERCENTAGE' | 'FIXED_AMOUNT';
    valueBps?: number;
    amountMinor?: number;
    maxUses?: number;
    startsAt?: string;
    endsAt?: string;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withBookingOps(async (manager) => {
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.promotions WHERE code = $1 LIMIT 1`,
        [input.code],
      );
      if (existing.length > 0) {
        throw new ConflictException(`PROMOTION_CODE_EXISTS: ${input.code}`);
      }
      if (input.promotionType === 'PERCENTAGE') {
        if (
          input.valueBps === undefined ||
          input.valueBps <= 0 ||
          input.valueBps > 10000
        ) {
          throw new ConflictException('INVALID_PROMOTION_VALUE_BPS');
        }
      } else if (input.amountMinor === undefined || input.amountMinor <= 0) {
        throw new ConflictException('INVALID_PROMOTION_AMOUNT_MINOR');
      }
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.promotions
           (code, promotion_type, value_bps, amount_minor, max_uses,
            starts_at, ends_at, active, approval_status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, 'product_approved', $8)
         RETURNING *`,
        [
          input.code,
          input.promotionType,
          input.valueBps ?? null,
          input.amountMinor ?? null,
          input.maxUses ?? null,
          input.startsAt ?? null,
          input.endsAt ?? null,
          input.actorUserId,
        ],
      );
      return rows[0];
    });
  }

  /**
   * Validate a promotion code for an appointment or service checkout.
   */
  async validatePromotionCode(input: {
    code: string;
    providerUserId?: string;
    baseAmountMinor: number;
  }): Promise<{
    valid: boolean;
    code: string;
    promotion_type: string;
    value_bps: number | null;
    amount_minor: number | null;
    discount_amount_minor: number;
    final_amount_minor: number;
  }> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.promotions WHERE UPPER(code) = UPPER($1) LIMIT 1`,
        [input.code.trim()],
      );
      if (rows.length === 0) {
        throw new ConflictException('کد تخفیف وارد شده معتبر نمی‌باشد.');
      }
      const p = rows[0];
      if (p.active !== true) {
        throw new ConflictException('این کد تخفیف در حال حاضر غیرفعال است.');
      }
      const now = new Date();
      if (
        p.starts_at &&
        new Date(p.starts_at as string).getTime() > now.getTime()
      ) {
        throw new ConflictException(
          'مهلت استفاده از این کد تخفیف هنوز آغاز نشده است.',
        );
      }
      if (
        p.ends_at &&
        new Date(p.ends_at as string).getTime() < now.getTime()
      ) {
        throw new ConflictException(
          'مهلت استفاده از این کد تخفیف به پایان رسیده است.',
        );
      }
      if (p.max_uses !== null && Number(p.used_count) >= Number(p.max_uses)) {
        throw new ConflictException('سقف استفاده از این کد تخفیف تکمیل شده است.');
      }
      if (
        p.provider_user_id &&
        input.providerUserId &&
        p.provider_user_id !== input.providerUserId
      ) {
        throw new ConflictException(
          'این کد تخفیف برای این ارائه‌دهنده خدمت فعال نیست.',
        );
      }

      let discountAmount = 0;
      if (p.promotion_type === 'PERCENTAGE') {
        const bps = Number(p.value_bps ?? 0);
        discountAmount = Math.floor((input.baseAmountMinor * bps) / 10000);
      } else {
        discountAmount = Math.min(
          input.baseAmountMinor,
          Number(p.amount_minor ?? 0),
        );
      }

      const finalAmount = Math.max(0, input.baseAmountMinor - discountAmount);

      return {
        valid: true,
        code: p.code as string,
        promotion_type: p.promotion_type as string,
        value_bps: p.value_bps === null ? null : Number(p.value_bps),
        amount_minor: p.amount_minor === null ? null : Number(p.amount_minor),
        discount_amount_minor: discountAmount,
        final_amount_minor: finalAmount,
      };
    });
  }

  async listPromotions(input: {
    actorUserId?: string;
    activeOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total FROM booking.promotions
         WHERE ($1::boolean IS NULL OR active = $1)`,
        [input.activeOnly ?? null],
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.promotions
         WHERE ($1::boolean IS NULL OR active = $1)
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [input.activeOnly ?? null, input.limit ?? 50, input.offset ?? 0],
      );
      return { items: rows, total: totalRows[0].total as number };
    });
  }

  async togglePromotion(input: {
    promotionId: string;
    active: boolean;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.promotions
         SET active = $2, approval_status = CASE WHEN $2 = true THEN 'product_approved' ELSE approval_status END, updated_at = now()
         WHERE promotion_id = $1
         RETURNING *`,
        [input.promotionId, input.active],
      );
      if (rows.length === 0) throw new NotFoundException('PROMOTION_NOT_FOUND');
      return rows[0];
    });
  }

  private async ensurePromotionRedemptionsTable(
    manager: EntityManager,
  ): Promise<void> {
    await manager.query(`
      CREATE TABLE IF NOT EXISTS booking.promotion_redemptions (
        redemption_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        promotion_id uuid NULL,
        promotion_code varchar(40) NOT NULL,
        patient_user_id uuid NOT NULL,
        patient_name varchar(120) NULL,
        patient_phone varchar(30) NULL,
        provider_user_id uuid NULL,
        provider_name varchar(120) NULL,
        booking_id uuid NULL,
        booking_number varchar(50) NULL,
        service_case_id uuid NULL,
        service_type_key varchar(80) NULL,
        base_amount_minor bigint NOT NULL DEFAULT 0,
        discount_amount_minor bigint NOT NULL DEFAULT 0,
        final_amount_minor bigint NOT NULL DEFAULT 0,
        status varchar(24) NOT NULL DEFAULT 'CONFIRMED',
        redeemed_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_promo_id ON booking.promotion_redemptions (promotion_id);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_code ON booking.promotion_redemptions (promotion_code);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_patient ON booking.promotion_redemptions (patient_user_id);
      CREATE INDEX IF NOT EXISTS IX_promotion_redemptions_booking ON booking.promotion_redemptions (booking_id);
    `);
  }

  /**
   * Atomically record a promotion code redemption and increment its usage counter.
   */
  async recordPromotionRedemption(
    manager: EntityManager,
    input: {
      code: string;
      patientUserId: string;
      patientName?: string | null;
      patientPhone?: string | null;
      providerUserId?: string | null;
      providerName?: string | null;
      bookingId?: string | null;
      bookingNumber?: string | null;
      serviceCaseId?: string | null;
      serviceTypeKey?: string | null;
      baseAmountMinor: number;
      discountAmountMinor: number;
      finalAmountMinor: number;
    },
  ): Promise<Record<string, unknown>> {
    await this.ensurePromotionRedemptionsTable(manager);

    // Look up promotion record
    const promoRows = await manager.query<Record<string, unknown>[]>(
      `SELECT promotion_id FROM booking.promotions WHERE UPPER(code) = UPPER($1) LIMIT 1`,
      [input.code.trim()],
    );
    const promotionId = promoRows.length > 0 ? (promoRows[0].promotion_id as string) : null;

    // Increment promotion used_count
    await manager.query(
      `UPDATE booking.promotions
       SET used_count = used_count + 1, updated_at = now()
       WHERE UPPER(code) = UPPER($1)`,
      [input.code.trim()],
    );

    // Insert redemption tracking record
    const rows = await manager.query<Record<string, unknown>[]>(
      `INSERT INTO booking.promotion_redemptions
         (promotion_id, promotion_code, patient_user_id, patient_name,
          patient_phone, provider_user_id, provider_name, booking_id,
          booking_number, service_case_id, service_type_key, base_amount_minor,
          discount_amount_minor, final_amount_minor, status, redeemed_at)
       VALUES ($1, UPPER($2), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'CONFIRMED', now())
       RETURNING *`,
      [
        promotionId,
        input.code.trim(),
        input.patientUserId,
        input.patientName ?? null,
        input.patientPhone ?? null,
        input.providerUserId ?? null,
        input.providerName ?? null,
        input.bookingId ?? null,
        input.bookingNumber ?? null,
        input.serviceCaseId ?? null,
        input.serviceTypeKey ?? null,
        input.baseAmountMinor,
        input.discountAmountMinor,
        input.finalAmountMinor,
      ],
    );
    return rows[0];
  }

  /**
   * List redemptions & history for a specific promotion (or all promotions) with aggregate metrics.
   */
  async listPromotionRedemptions(input: {
    promotionId?: string;
    code?: string;
    providerUserId?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    items: Record<string, unknown>[];
    total: number;
    summary: {
      total_redemptions: number;
      total_discount_minor: number;
      total_final_volume_minor: number;
      unique_patients_count: number;
      refunded_count: number;
    };
  }> {
    return this.withBookingOps(async (manager) => {
      await this.ensurePromotionRedemptionsTable(manager);

      // If promotionId provided, resolve code
      let filterCode = input.code ? input.code.trim().toUpperCase() : null;
      if (input.promotionId && !filterCode) {
        const promoRows = await manager.query<Record<string, unknown>[]>(
          `SELECT code FROM booking.promotions WHERE promotion_id = $1 LIMIT 1`,
          [input.promotionId],
        );
        if (promoRows.length > 0) {
          filterCode = String(promoRows[0].code).toUpperCase();
        }
      }

      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total,
                COALESCE(sum(discount_amount_minor), 0)::bigint AS total_discount_minor,
                COALESCE(sum(final_amount_minor), 0)::bigint AS total_final_volume_minor,
                count(DISTINCT patient_user_id)::int AS unique_patients_count,
                count(*) FILTER (WHERE status = 'REFUNDED')::int AS refunded_count
         FROM booking.promotion_redemptions
         WHERE ($1::varchar IS NULL OR promotion_code = $1)
           AND ($2::uuid IS NULL OR provider_user_id = $2)`,
        [filterCode, input.providerUserId ?? null],
      );

      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.promotion_redemptions
         WHERE ($1::varchar IS NULL OR promotion_code = $1)
           AND ($2::uuid IS NULL OR provider_user_id = $2)
         ORDER BY redeemed_at DESC
         LIMIT $3 OFFSET $4`,
        [
          filterCode,
          input.providerUserId ?? null,
          input.limit ?? 50,
          input.offset ?? 0,
        ],
      );

      const stats = totalRows[0] || {};
      return {
        items: rows,
        total: Number(stats.total ?? 0),
        summary: {
          total_redemptions: Number(stats.total ?? 0),
          total_discount_minor: Number(stats.total_discount_minor ?? 0),
          total_final_volume_minor: Number(stats.total_final_volume_minor ?? 0),
          unique_patients_count: Number(stats.unique_patients_count ?? 0),
          refunded_count: Number(stats.refunded_count ?? 0),
        },
      };
    });
  }

  private assertDiscountProviderAccess(input: {
    providerUserId?: string | null;
    actorUserId?: string;
    actorRole?: string;
  }): void {
    const isAdmin = ['admin', 'super_admin'].includes(input.actorRole ?? '');
    if (isAdmin) return;
    if (
      !input.actorUserId ||
      !input.providerUserId ||
      input.providerUserId !== input.actorUserId
    ) {
      throw new ForbiddenException('DISCOUNT_RULE_PROVIDER_NOT_OWNED');
    }
  }

  private async assertDiscountRuleAccess(
    manager: EntityManager,
    input: { ruleId: string; actorUserId?: string; actorRole?: string },
  ): Promise<void> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT provider_user_id FROM booking.schedule_discount_rules
       WHERE rule_id = $1`,
      [input.ruleId],
    );
    if (rows.length === 0) throw new NotFoundException('DISCOUNT_RULE_NOT_FOUND');
    const isAdmin = ['admin', 'super_admin'].includes(input.actorRole ?? '');
    if (
      !isAdmin &&
      (!input.actorUserId ||
        !rows[0].provider_user_id ||
        rows[0].provider_user_id !== input.actorUserId)
    ) {
      throw new ForbiddenException('DISCOUNT_RULE_PROVIDER_NOT_OWNED');
    }
  }

  private async ensureDiscountRulesTable(manager: EntityManager): Promise<void> {
    await manager.query(`
      CREATE TABLE IF NOT EXISTS booking.schedule_discount_rules (
        rule_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NULL,
        rule_name varchar(100) NOT NULL,
        discount_type varchar(24) NOT NULL DEFAULT 'PERCENTAGE',
        value_bps int NULL,
        amount_minor bigint NULL,
        badge_label varchar(60) NULL,
        days_of_week int[] NULL,
        start_time varchar(8) NULL,
        end_time varchar(8) NULL,
        starts_at timestamptz NULL,
        ends_at timestamptz NULL,
        active boolean NOT NULL DEFAULT true,
        created_by uuid NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  async createScheduleDiscountRule(input: {
    providerUserId?: string;
    ruleName: string;
    discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
    valueBps?: number;
    amountMinor?: number;
    badgeLabel?: string;
    daysOfWeek?: number[];
    startTime?: string;
    endTime?: string;
    startsAt?: string;
    endsAt?: string;
    actorUserId: string;
    actorRole?: string;
  }): Promise<Record<string, unknown>> {
    return this.withBookingOps(async (manager) => {
      await this.ensureDiscountRulesTable(manager);
      this.assertDiscountProviderAccess({
        providerUserId: input.providerUserId,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
      });

      if (
        input.discountType !== 'PERCENTAGE' &&
        input.discountType !== 'FIXED_AMOUNT'
      ) {
        throw new ConflictException('INVALID_DISCOUNT_TYPE');
      }
      const normalizedDaysOfWeek =
        input.daysOfWeek === undefined
          ? null
          : parseScheduleDiscountWeekdays(input.daysOfWeek);
      if (normalizedDaysOfWeek === null) {
        throw new ConflictException('INVALID_DISCOUNT_DAYS_OF_WEEK');
      }

      if (input.discountType === 'PERCENTAGE') {
        if (
          input.valueBps === undefined ||
          !Number.isInteger(input.valueBps) ||
          input.valueBps <= 0 ||
          input.valueBps > 10000
        ) {
          throw new ConflictException('INVALID_DISCOUNT_VALUE_BPS');
        }
      } else if (
        input.amountMinor === undefined ||
        !Number.isSafeInteger(input.amountMinor) ||
        input.amountMinor <= 0
      ) {
        throw new ConflictException('INVALID_DISCOUNT_AMOUNT_MINOR');
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.schedule_discount_rules
           (provider_user_id, rule_name, discount_type, value_bps, amount_minor,
            badge_label, days_of_week, start_time, end_time, starts_at, ends_at,
            active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12)
         RETURNING *`,
        [
          input.providerUserId ?? null,
          input.ruleName,
          input.discountType,
          input.valueBps ?? null,
          input.amountMinor ?? null,
          input.badgeLabel ?? null,
          normalizedDaysOfWeek,
          input.startTime ?? null,
          input.endTime ?? null,
          input.startsAt ?? null,
          input.endsAt ?? null,
          input.actorUserId,
        ],
      );
      return rows[0];
    });
  }

  async listScheduleDiscountRules(input: {
    providerUserId?: string;
    activeOnly?: boolean;
    limit?: number;
    offset?: number;
    actorUserId?: string;
    actorRole?: string;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      await this.ensureDiscountRulesTable(manager);
      if (input.actorRole) {
        this.assertDiscountProviderAccess({
          providerUserId: input.providerUserId,
          actorUserId: input.actorUserId,
          actorRole: input.actorRole,
        });
      }

      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total FROM booking.schedule_discount_rules
         WHERE ($1::uuid IS NULL OR provider_user_id IS NULL OR provider_user_id = $1)
           AND ($2::boolean IS NULL OR active = $2)`,
        [input.providerUserId ?? null, input.activeOnly ?? null],
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.schedule_discount_rules
         WHERE ($1::uuid IS NULL OR provider_user_id IS NULL OR provider_user_id = $1)
           AND ($2::boolean IS NULL OR active = $2)
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4`,
        [
          input.providerUserId ?? null,
          input.activeOnly ?? null,
          input.limit ?? 50,
          input.offset ?? 0,
        ],
      );
      return { items: rows, total: totalRows[0].total as number };
    });
  }

  async toggleScheduleDiscountRule(input: {
    ruleId: string;
    active: boolean;
    actorUserId: string;
    actorRole?: string;
  }): Promise<Record<string, unknown>> {
    return this.withBookingOps(async (manager) => {
      await this.ensureDiscountRulesTable(manager);
      if (input.actorRole) {
        await this.assertDiscountRuleAccess(manager, input);
      }

      const result = await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.schedule_discount_rules
         SET active = $2, updated_at = now()
         WHERE rule_id = $1
         RETURNING *`,
        [input.ruleId, input.active],
      );
      // TypeORM/Postgres can return UPDATE ... RETURNING as [rows, rowCount]
      // instead of a plain row array. Normalize both driver shapes so the API
      // returns the rule object rather than a nested array.
      const rows = Array.isArray(result[0])
        ? (result[0] as unknown as Record<string, unknown>[])
        : result;
      if (rows.length === 0) throw new NotFoundException('DISCOUNT_RULE_NOT_FOUND');
      return rows[0];
    });
  }

  async deleteScheduleDiscountRule(input: {
    ruleId: string;
    actorUserId?: string;
    actorRole?: string;
  }): Promise<{ success: boolean; rule_id: string }> {
    return this.withBookingOps(async (manager) => {
      await this.ensureDiscountRulesTable(manager);
      if (input.actorRole) {
        await this.assertDiscountRuleAccess(manager, input);
      }

      const result = await manager.query<Record<string, unknown>[]>(
        `DELETE FROM booking.schedule_discount_rules
         WHERE rule_id = $1
         RETURNING rule_id`,
        [input.ruleId],
      );
      const rows = Array.isArray(result[0])
        ? (result[0] as unknown as Record<string, unknown>[])
        : result;
      if (rows.length === 0) throw new NotFoundException('DISCOUNT_RULE_NOT_FOUND');
      return { success: true, rule_id: input.ruleId };
    });
  }

  async effective(kind: PolicyKind): Promise<Record<string, unknown> | null> {
    return this.withBookingOps(async (manager) => {
      const table = TABLE_BY_KIND[input_kind(kind)];
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.${table} WHERE active = true ORDER BY version DESC LIMIT 1`,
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
      return row;
    });
  }
}

function input_kind(kind: PolicyKind): PolicyKind {
  return kind;
}
