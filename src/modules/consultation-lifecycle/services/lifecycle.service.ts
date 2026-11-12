import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { CaseWorkflowService } from '../../service-case/services/workflow.service';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { PharmacistServiceProfile } from '../../pharmacist-services/entities/pharmacist.entity';
import { PharmacistEligibilityService } from '../../pharmacist-services/services/eligibility.service';
import {
  APPEAL_REASON_CODES,
  END_REASON_CODES,
  LIFECYCLE_DEFAULTS,
  LIFECYCLE_OPS_SERVICE,
  LIFECYCLE_SCHEMA,
  SURVEY_AXES,
  SYSTEM_ACTOR,
  type AppealOutcome,
} from '../../consultation-commerce/constants';
import type {
  ApproveCatalogItemDto,
  ApproveTemplateDto,
  ConfirmSettlementLaunchDto,
  CreateAppealDto,
  CreateNotificationTemplateDto,
  CreatePendingOrderDto,
  CreateReportDto,
  CreateSurveyDto,
  CreateWalletHoldDto,
  RecordBackupDrillDto,
  RequestEndDto,
  RespondEndDto,
  ResolveReportLaunchDto,
  ReviewAppealLaunchDto,
} from '../dto/lifecycle.dto';

type DbRow = Record<string, unknown>;
type LifecyclePolicy = typeof LIFECYCLE_DEFAULTS;

const SYSTEM_USER: AuthenticatedUser = {
  sub: SYSTEM_ACTOR,
  user_id: SYSTEM_ACTOR,
  role: UserRole.SUPER_ADMIN,
};

function str(row: DbRow | null | undefined, key: string): string | null {
  const value = row?.[key];
  return typeof value === 'string' ? value : null;
}
function num(row: DbRow | null | undefined, key: string): number | null {
  const value = row?.[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : typeof value === 'string' &&
        value.trim() !== '' &&
        Number.isFinite(Number(value))
      ? Number(value)
      : null;
}
function date(row: DbRow | null | undefined, key: string): Date | null {
  const value = row?.[key];
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}
function record(row: DbRow | null | undefined, key: string): DbRow | null {
  const value = row?.[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as DbRow)
    : null;
}
function addHours(value: Date, hours: number): Date {
  return new Date(value.getTime() + hours * 3_600_000);
}
function addMinutes(value: Date, minutes: number): Date {
  return new Date(value.getTime() + minutes * 60_000);
}

/** Additive lifecycle engine. All SQL results are typed; no PHI is logged. */
@Injectable()
export class ConsultationLifecycleService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly encryption: EncryptionService,
    private readonly workflow: CaseWorkflowService,
    private readonly eligibility: PharmacistEligibilityService,
  ) {}

  private service<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.rls.withService(LIFECYCLE_OPS_SERVICE, work);
  }

  private actor<T>(
    actorUserId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withActor(work, actorUserId);
  }

  /**
   * Acceptance runs in the SAME transaction as entitlement consumption. The
   * `pharmacist-ops` identity is accepted by service_case v1 and commerce v1
   * RLS policies; no nested transaction and no post-commit charge.
   */
  private pharmacistOps<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withService('pharmacist-ops', work);
  }

  private async q<T extends DbRow = DbRow>(
    manager: EntityManager,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return manager.query<T[]>(sql, params);
  }

  private async policy(manager: EntityManager): Promise<LifecyclePolicy> {
    const rows = await this.q(
      manager,
      `SELECT config FROM ${LIFECYCLE_SCHEMA}.lifecycle_policies
        WHERE key='lifecycle' AND version=1 AND active=true LIMIT 1`,
    );
    const config = record(rows[0], 'config');
    if (!config)
      throw new ServiceUnavailableException('LIFECYCLE_POLICY_NOT_CONFIGURED');
    return config as unknown as LifecyclePolicy;
  }

  /** Active, versioned lifecycle policy for truthful UI timing labels. */
  async publicPolicy(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => ({
      ...(await this.policy(manager)),
    }));
  }

  private async nextSettlementDate(
    manager: EntityManager,
    after: Date,
  ): Promise<Date> {
    const policy = await this.policy(manager);
    const days = [...policy.settlement_calendar_days].sort((a, b) => a - b);
    const y = after.getUTCFullYear();
    const m = after.getUTCMonth();
    const candidates: Date[] = [];
    for (const monthOffset of [0, 1, 2]) {
      for (const day of days)
        candidates.push(new Date(Date.UTC(y, m + monthOffset, day)));
    }
    return (
      candidates.find((c) => c.getTime() >= after.getTime()) ??
      candidates[candidates.length - 1]
    );
  }

  private assertPatient(actor: AuthenticatedUser): void {
    if (actor.role !== UserRole.PATIENT)
      throw new ForbiddenException('PATIENT_ONLY');
  }

  private assertProvider(actor: AuthenticatedUser): void {
    if (
      actor.role !== UserRole.PHARMACIST &&
      actor.role !== UserRole.ADMIN &&
      actor.role !== UserRole.SUPER_ADMIN
    )
      throw new ForbiddenException('PROVIDER_OR_ADMIN_ONLY');
  }

  private assertAdmin(actor: AuthenticatedUser): void {
    if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('ADMIN_ONLY');
    }
  }

  async createPendingOrder(
    actor: AuthenticatedUser,
    dto: CreatePendingOrderDto,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.actor(actor.user_id, async (manager) => {
      const caseRows = await this.q(
        manager,
        `SELECT case_id, owner_user_id, status FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(serviceCase, 'owner_user_id') !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      if (dto.serviceTypeKey === 'doctor') {
        throw new ServiceUnavailableException('DOCTOR_SERVICE_NOT_ENABLED');
      }
      const policy = await this.policy(manager);
      const pricingRows = await this.q(
        manager,
        `SELECT config FROM consultation_commerce.commerce_policies
          WHERE key='pricing' AND active=true ORDER BY version DESC LIMIT 1`,
      );
      const pricing = record(pricingRows[0], 'config');
      const amountMinor = num(pricing ?? undefined, 'single_price_minor');
      if (!pricing || amountMinor === null || amountMinor <= 0) {
        throw new ServiceUnavailableException('PRICING_POLICY_NOT_CONFIGURED');
      }
      const providerShare = num(pricing, 'provider_share_minor');
      const platformShare = num(pricing, 'platform_share_minor');
      const currency = str(pricing, 'currency') ?? 'IRR';
      const priceSnapshot = {
        amount_minor: amountMinor,
        currency,
        provider_share_minor: providerShare,
        platform_share_minor: platformShare,
        share_decision_pending:
          providerShare === null || platformShare === null,
        pricing_config_version: 2,
        captured_at: new Date().toISOString(),
      };
      const result = await this.q(
        manager,
        `INSERT INTO consultation_commerce.consultation_orders
           (order_id, case_id, user_id, method, service_type_key, status,
            amount_minor, currency, policy_snapshot, price_snapshot,
            idempotency_key, gateway_error_code, created_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4,
            'pending_acceptance', 0, 'IRR', $5::jsonb, $6::jsonb, $7, NULL, now())
         ON CONFLICT (case_id) DO UPDATE SET
           method=EXCLUDED.method, service_type_key=EXCLUDED.service_type_key,
           idempotency_key=EXCLUDED.idempotency_key,
           policy_snapshot=EXCLUDED.policy_snapshot,
           price_snapshot=EXCLUDED.price_snapshot,
           status='pending_acceptance'
         RETURNING order_id, status, amount_minor`,
        [
          dto.caseId,
          actor.user_id,
          dto.method,
          dto.serviceTypeKey,
          { ...policy, source: 'consultation_lifecycle' },
          priceSnapshot,
          dto.idempotencyKey,
        ],
      );
      // Launch-readiness: order creation and queue transition are ATOMIC.
      // A failed transition rolls back the order; a repeated call is idempotent.
      const caseState = await this.q(
        manager,
        `SELECT status FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      const currentStatus = str(caseState[0], 'status') ?? '';
      if (
        !['awaiting_payment', 'submitted', 'awaiting_assignment'].includes(
          currentStatus,
        )
      ) {
        throw new ConflictException('CASE_NOT_ELIGIBLE_FOR_PENDING_ORDER');
      }
      if (currentStatus !== 'awaiting_assignment') {
        const now = new Date();
        await this.workflow.transition({
          manager,
          caseId: dto.caseId,
          to: 'awaiting_assignment',
          actor,
          actorKind: 'patient',
          proof: {},
          serviceContext: false,
          acceptanceDueAt: addMinutes(now, policy.acceptance_due_minutes),
          auditEvent: 'case.queued_pending_acceptance',
        });
      }
      return result[0] ?? { skipped: true };
    });
  }

  /** Backward-compatible wrapper for callers that own no transaction. */
  async consumeOnAcceptance(caseId: string): Promise<Record<string, unknown>> {
    return this.service((manager) =>
      this.consumeOnAcceptanceWithinTransaction(manager, caseId),
    );
  }

  /**
   * Launch-readiness: called INSIDE the provider-acceptance transaction.
   * The caller already established the `pharmacist-ops` RLS context, which the
   * commerce v1 RLS policies accept for writes. No nested transaction, no
   * post-commit charge, no silent optional dependency.
   */
  async consumeOnAcceptanceWithinTransaction(
    manager: EntityManager,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    const orders = await this.q(
      manager,
      `SELECT * FROM consultation_commerce.consultation_orders
        WHERE case_id=$1::uuid AND status='pending_acceptance'`,
      [caseId],
    );
    const order = orders[0];
    if (!order) return { skipped: true, reason: 'NO_PENDING_ORDER' };
    const policy = await this.policy(manager);
    const price = num(record(order, 'price_snapshot'), 'amount_minor');
    if (price === null || price <= 0)
      throw new ConflictException('PENDING_ORDER_PRICE_INVALID');
    const now = new Date();
    const method = str(order, 'method') ?? '';
    const userId = str(order, 'user_id');
    const idempotencyKey = str(order, 'idempotency_key') ?? '';
    const orderId = str(order, 'order_id');
    if (!userId || !orderId)
      throw new ConflictException('PENDING_ORDER_INVALID');

    if (method === 'free_trial') {
      const quotas = await this.q(
        manager,
        `SELECT quota_id, remaining_count FROM consultation_commerce.free_trial_quotas
          WHERE user_id=$1::uuid FOR UPDATE`,
        [userId],
      );
      const quota = quotas[0];
      const remaining = num(quota, 'remaining_count');
      const quotaId = str(quota, 'quota_id');
      if (!quota || remaining === null || remaining <= 0 || !quotaId) {
        throw new ConflictException('NO_FREE_TRIAL_REMAINING');
      }
      await this.q(
        manager,
        `UPDATE consultation_commerce.free_trial_quotas
            SET remaining_count=remaining_count-1 WHERE quota_id=$1::uuid`,
        [quotaId],
      );
      await this.q(
        manager,
        `INSERT INTO consultation_commerce.trial_consumptions
           (consumption_id, user_id, case_id, service_type_key,
            idempotency_key, restored_at, restore_reason, consumed_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'pharmacist', $3, NULL, NULL, $4)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [userId, caseId, `trial:${idempotencyKey}`, now],
      );
    } else if (method === 'pro_quota') {
      const subs = await this.q(
        manager,
        `SELECT subscription_id, quota_used, quota_total
           FROM consultation_commerce.user_subscriptions
          WHERE user_id=$1::uuid AND status='active' AND ends_at > now()
          ORDER BY ends_at DESC LIMIT 1 FOR UPDATE`,
        [userId],
      );
      const sub = subs[0];
      const used = num(sub, 'quota_used');
      const total = num(sub, 'quota_total');
      const subId = str(sub, 'subscription_id');
      if (!sub || used === null || total === null || used >= total || !subId) {
        throw new ConflictException('NO_ACTIVE_PRO_QUOTA');
      }
      await this.q(
        manager,
        `UPDATE consultation_commerce.user_subscriptions
            SET quota_used=quota_used+1 WHERE subscription_id=$1::uuid`,
        [subId],
      );
      await this.q(
        manager,
        `INSERT INTO consultation_commerce.quota_consumptions
           (consumption_id, subscription_id, case_id, idempotency_key, consumed_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4)
         ON CONFLICT (case_id) DO NOTHING`,
        [subId, caseId, `quota:${idempotencyKey}`, now],
      );
    } else {
      const field = method === 'cash' ? 'cash_minor' : 'compensatory_minor';
      const wallets = await this.q(
        manager,
        `SELECT wallet_id, ${field} AS balance FROM consultation_commerce.user_wallets
          WHERE user_id=$1::uuid FOR UPDATE`,
        [userId],
      );
      const wallet = wallets[0];
      const balance = num(wallet, 'balance');
      const walletId = str(wallet, 'wallet_id');
      if (!wallet || balance === null || balance < price || !walletId) {
        throw new ConflictException('INSUFFICIENT_BALANCE');
      }
      await this.q(
        manager,
        `UPDATE consultation_commerce.user_wallets
            SET ${field}=${field}-$2::bigint, updated_at=$3 WHERE wallet_id=$1::uuid`,
        [walletId, price, now],
      );
      await this.q(
        manager,
        `INSERT INTO consultation_commerce.wallet_ledger_entries
           (entry_id, wallet_id, user_id, balance_type, direction, amount_minor,
            reason, reference_type, reference_id, idempotency_key,
            policy_snapshot, created_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 'debit', $4,
           'consultation_single_purchase_after_acceptance',
           'consultation_order', NULL, $5, $6::jsonb, $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          walletId,
          userId,
          method,
          price,
          `debit:${idempotencyKey}`,
          { ...policy, source: 'consultation_lifecycle' },
          now,
        ],
      );
    }
    const updated = await this.q(
      manager,
      `UPDATE consultation_commerce.consultation_orders
          SET status='entitlement_consumed',
              amount_minor=CASE WHEN method IN ('cash','compensatory') THEN $2::bigint ELSE 0 END
        WHERE order_id=$1::uuid RETURNING order_id, status, amount_minor`,
      [orderId, price],
    );
    return updated[0] ?? { skipped: true };
  }

  /**
   * Launch-readiness P0: provider acceptance WITHOUT a legacy offer row.
   * A transaction-local advisory lock + row lock + DB unique acceptance index
   * guarantee exactly one winner. Capability, availability and product-approved
   * catalog are checked from live server data. Consumption is atomic.
   */
  async acceptCase(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    if (actor.role !== UserRole.PHARMACIST)
      throw new ForbiddenException('PROVIDER_ONLY');
    return this.pharmacistOps(async (manager) => {
      await this.q(
        manager,
        `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`,
        [caseId],
      );
      const rows = await this.q(
        manager,
        `SELECT c.case_id, c.status, c.owner_user_id,
                c.assigned_provider_user_id, c.acceptance_due_at,
                c.topic_id, c.intent_id, c.question_encrypted,
                p.provider_profile_id, p.free_form_enabled
           FROM service_case.service_cases c
           JOIN pharmacist_services.provider_profiles p
             ON p.user_id=$2::uuid
          WHERE c.case_id=$1::uuid FOR UPDATE OF c`,
        [caseId, actor.user_id],
      );
      const row = rows[0];
      if (!row) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(row, 'status') !== 'awaiting_assignment')
        throw new ConflictException('CASE_NOT_AWAITING_ASSIGNMENT');
      if (str(row, 'assigned_provider_user_id'))
        throw new ConflictException('CASE_ALREADY_ACCEPTED');
      const due = date(row, 'acceptance_due_at');
      if (!due || due.getTime() <= Date.now())
        throw new ConflictException('ACCEPTANCE_WINDOW_EXPIRED');

      const eligible = await this.q(
        manager,
        `SELECT 1
           FROM pharmacist_services.provider_profiles p
           LEFT JOIN service_case.service_topics t ON t.topic_id=$2::uuid
           LEFT JOIN service_case.service_intents i ON i.intent_id=$3::uuid
          WHERE p.user_id=$1::uuid
            AND p.accepting_cases=true
            AND p.verification_status='verified'
            AND ($2::uuid IS NULL OR (t.active=true AND t.approval_status='product_approved'))
            AND ($3::uuid IS NULL OR (i.active=true AND i.approval_status='product_approved'))
            AND (
              ($2::uuid IS NULL AND $3::uuid IS NULL AND p.free_form_enabled=true)
              OR EXISTS (
                SELECT 1 FROM pharmacist_services.capabilities cap
                 WHERE cap.provider_profile_id=p.provider_profile_id
                   AND cap.active=true
                   AND (cap.topic_id IS NULL OR cap.topic_id=$2::uuid)
                   AND (cap.intent_id IS NULL OR cap.intent_id=$3::uuid)
              )
            )
            AND EXISTS (
              SELECT 1 FROM pharmacist_services.availability a
               WHERE a.provider_profile_id=p.provider_profile_id
                 AND a.weekday = EXTRACT(DOW FROM (now() AT TIME ZONE 'Asia/Tehran'))::int
                 AND (EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Tehran'))*60
                      + EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Asia/Tehran')))::int
                     BETWEEN a.start_minute AND a.end_minute - 1
            )`,
        [actor.user_id, str(row, 'topic_id'), str(row, 'intent_id')],
      );
      if (!eligible.length)
        throw new ForbiddenException('PROVIDER_NOT_ELIGIBLE_FOR_CASE');

      // F-003: use the same live evaluator as the offer-based acceptance.
      // Keep the stricter catalog SQL above; do not replace it with a role or
      // profile Boolean. The case row is already locked in THIS transaction.
      const currentCase = await manager.getRepository(ServiceCase).findOne({
        where: { case_id: caseId },
      });
      const profile = await manager
        .getRepository(PharmacistServiceProfile)
        .findOne({
          where: { user_id: actor.user_id },
        });
      if (!currentCase || !profile) {
        throw new ForbiddenException('PROVIDER_NOT_ELIGIBLE_FOR_CASE');
      }
      const evaluation = await this.eligibility.evaluate(
        manager,
        currentCase,
        profile,
        await this.eligibility.assignmentConfig(manager),
      );
      if (!evaluation.eligible) {
        throw new ForbiddenException(
          evaluation.disqualificationCode ?? 'PROVIDER_NOT_ELIGIBLE_FOR_CASE',
        );
      }

      const pending = await this.q(
        manager,
        `SELECT order_id FROM consultation_commerce.consultation_orders
          WHERE case_id=$1::uuid AND status='pending_acceptance'`,
        [caseId],
      );
      if (!pending.length) throw new ConflictException('NO_PENDING_ORDER');

      const now = new Date();
      await this.workflow.transition({
        manager,
        caseId,
        to: 'accepted',
        actor,
        actorKind: 'provider',
        serviceContext: true,
        proof: { assignmentOfferValid: true },
        assignedProviderUserId: actor.user_id,
        acceptedAt: now,
        firstResponseDueAt: null,
        finalAnswerDueAt: null,
        slaWarningAt: null,
        auditEvent: 'case.accepted',
      });
      await this.consumeOnAcceptanceWithinTransaction(manager, caseId);
      await this.q(
        manager,
        `INSERT INTO pharmacist_services.assignment_offers
           (offer_id, case_id, provider_user_id, provider_profile_id, status,
            score, selection_reason, manual, expires_at, resolved_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'accepted',
            0, '{}'::jsonb, false, now(), now())
         ON CONFLICT (case_id) WHERE status='accepted' DO NOTHING`,
        [caseId, actor.user_id, str(row, 'provider_profile_id')],
      );
      return { case_id: caseId, status: 'accepted', accepted_at: now };
    });
  }

  /** Launch-readiness P0: patient cancels BEFORE acceptance, no charge. */
  async cancelBeforeAcceptance(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.actor(actor.user_id, async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT case_id, owner_user_id, status
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [caseId],
      );
      const row = rows[0];
      if (!row) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(row, 'owner_user_id') !== actor.user_id)
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      if (str(row, 'status') === 'cancelled')
        return { status: 'cancelled_no_charge', idempotent: true };
      if (str(row, 'status') !== 'awaiting_assignment')
        throw new ConflictException('CASE_NOT_CANCELLABLE_BEFORE_ACCEPTANCE');
      const now = new Date();
      await this.workflow.transition({
        manager,
        caseId,
        to: 'cancelled',
        actor,
        actorKind: 'patient',
        serviceContext: false,
        proof: {},
        reason: 'patient_cancelled_before_acceptance',
        auditEvent: 'case.cancelled_before_acceptance',
      });
      await this.q(
        manager,
        `UPDATE consultation_commerce.consultation_orders
            SET status='cancelled_no_charge'
          WHERE case_id=$1::uuid AND status='pending_acceptance'`,
        [caseId],
      );
      await this.notice(
        manager,
        caseId,
        actor.user_id,
        'case.cancelled_before_acceptance',
        now,
      );
      return { status: 'cancelled_no_charge', idempotent: false };
    });
  }

  /** Server-owned current subscription; never a client-invented plan. */
  async getCurrentSubscription(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.actor(actor.user_id, async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT subscription_id, plan_key, plan_snapshot, started_at, ends_at,
                quota_total, quota_used, status
           FROM consultation_commerce.user_subscriptions
          WHERE user_id=$1::uuid AND status='active' AND ends_at > now()
          ORDER BY ends_at DESC LIMIT 1`,
        [actor.user_id],
      );
      const row = rows[0];
      if (!row) return { subscription: null, pro_quota: 0 };
      const snapshot = record(row, 'plan_snapshot');
      return {
        subscription: {
          subscription_id: str(row, 'subscription_id'),
          plan_key: str(row, 'plan_key'),
          plan_name_fa: null,
          price_minor: num(snapshot, 'price_minor'),
          duration_days: num(snapshot, 'duration_days'),
          started_at: date(row, 'started_at')?.toISOString() ?? null,
          ends_at: date(row, 'ends_at')?.toISOString() ?? null,
          quota_total: num(row, 'quota_total'),
          quota_used: num(row, 'quota_used'),
          quota_remaining:
            (num(row, 'quota_total') ?? 0) - (num(row, 'quota_used') ?? 0),
          status: str(row, 'status'),
          renewal_at: null,
        },
        pro_quota:
          (num(row, 'quota_total') ?? 0) - (num(row, 'quota_used') ?? 0),
      };
    });
  }

  /** Real subscription expiry worker (idempotent). */
  async expireSubscriptions(
    nowInput: Date = new Date(),
  ): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `UPDATE consultation_commerce.user_subscriptions
            SET status='expired'
          WHERE status='active' AND ends_at <= $1
            AND status <> 'expired' RETURNING subscription_id`,
        [nowInput],
      );
      return { expired: rows.length, server_time: nowInput.toISOString() };
    });
  }

  async listPendingNotices(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT notice_id, case_id, event_type, status, delivery_status,
                attempts, last_error_code, created_at
           FROM ${LIFECYCLE_SCHEMA}.lifecycle_notices
          ORDER BY created_at DESC LIMIT 200`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async listNotificationTemplates(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT template_id, event_type, locale, subject_fa, body_fa,
                approval_status, version, approved_at
           FROM ${LIFECYCLE_SCHEMA}.notification_templates
          ORDER BY event_type, version DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async createNotificationTemplate(
    actor: AuthenticatedUser,
    dto: CreateNotificationTemplateDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    if (!/^[a-z][a-z0-9_.-]{2,80}$/.test(dto.eventType))
      throw new BadRequestException('INVALID_EVENT_TYPE');
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.notification_templates
           (template_id, event_type, locale, subject_fa, body_fa,
            approval_status, version, created_by, created_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4,
            'awaiting_product_approval', 1, $5::uuid, now())
         ON CONFLICT (event_type, locale, version) DO UPDATE SET
           subject_fa=EXCLUDED.subject_fa, body_fa=EXCLUDED.body_fa,
           approval_status='awaiting_product_approval', approved_by=NULL,
           approved_at=NULL
         RETURNING template_id, approval_status`,
        [dto.eventType, dto.locale, dto.subjectFa, dto.bodyFa, actor.user_id],
      );
      return rows[0] ?? { skipped: true };
    });
  }

  async approveNotificationTemplate(
    actor: AuthenticatedUser,
    templateId: string,
    dto: ApproveTemplateDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    if (!dto.reason || dto.reason.trim().length < 3)
      throw new BadRequestException('APPROVAL_REASON_REQUIRED');
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `UPDATE ${LIFECYCLE_SCHEMA}.notification_templates
            SET approval_status='product_approved', approved_by=$2::uuid,
                approved_at=now()
          WHERE template_id=$1::uuid
          RETURNING template_id, event_type, approval_status`,
        [templateId, actor.user_id],
      );
      if (!rows.length) throw new NotFoundException('TEMPLATE_NOT_FOUND');
      return { ...rows[0], reason: dto.reason.trim() };
    });
  }

  /**
   * In-App dispatcher. No template => notice stays pending and attempts are
   * recorded; never a fabricated delivery. External Push/SMS remain BLOCKED.
   */
  async dispatchPendingNotices(
    nowInput: Date = new Date(),
  ): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT n.notice_id, n.case_id, n.recipient_user_id, n.event_type,
                n.dedupe_key, t.subject_fa, t.body_fa, t.template_id
           FROM ${LIFECYCLE_SCHEMA}.lifecycle_notices n
           LEFT JOIN LATERAL (
             SELECT subject_fa, body_fa, template_id
               FROM ${LIFECYCLE_SCHEMA}.notification_templates t
              WHERE t.event_type=n.event_type AND t.locale='fa-IR'
                AND t.approval_status='product_approved'
              ORDER BY t.version DESC LIMIT 1
           ) t ON true
          WHERE n.status='pending_template_approval'
          ORDER BY n.created_at ASC LIMIT 100`,
      );
      let dispatched = 0;
      let blocked = 0;
      for (const row of rows) {
        const caseId = str(row, 'case_id');
        const recipient = str(row, 'recipient_user_id');
        const subject = str(row, 'subject_fa');
        const body = str(row, 'body_fa');
        if (!caseId || !recipient || !subject || !body) {
          blocked += 1;
          await this.q(
            manager,
            `UPDATE ${LIFECYCLE_SCHEMA}.lifecycle_notices
                SET attempts=attempts+1, last_error_code='TEMPLATE_NOT_APPROVED'
              WHERE notice_id=$1::uuid`,
            [str(row, 'notice_id')],
          );
          continue;
        }
        const inserted = await this.q(
          manager,
          `INSERT INTO notification.notifications
             (notification_id, user_id, patient_id, template_id,
              custom_subject, custom_body, channel, status, priority, type,
              metadata, idempotency_key)
           VALUES (gen_random_uuid(), $1::uuid, NULL, $2::uuid,
              $3, $4, 'in_app', 'pending', 'MEDIUM', 'SYSTEM',
              $5::jsonb, $6)
           ON CONFLICT DO NOTHING
           RETURNING notification_id`,
          [
            recipient,
            str(row, 'template_id'),
            subject,
            body,
            { case_id: caseId, event_type: str(row, 'event_type') },
            str(row, 'dedupe_key'),
          ],
        );
        const notificationId = str(inserted[0], 'notification_id');
        await this.q(
          manager,
          `UPDATE ${LIFECYCLE_SCHEMA}.lifecycle_notices
              SET status='dispatched_in_app',
                  delivery_status='in_app_pending',
                  notification_id=$2::uuid, attempts=attempts+1,
                  last_error_code=NULL, dispatched_at=$3
            WHERE notice_id=$1::uuid`,
          [str(row, 'notice_id'), notificationId, nowInput],
        );
        dispatched += 1;
      }
      return { dispatched, blocked, server_time: nowInput.toISOString() };
    });
  }

  async listIntegrations(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT integration_key, category, provider, status, decision_key,
                reason, updated_at
           FROM ${LIFECYCLE_SCHEMA}.integrations ORDER BY integration_key`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async listCatalog(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const topics = await this.q(
        manager,
        `SELECT topic_id, key, name_fa, active, approval_status,
                product_approved_at, out_of_scope
           FROM service_case.service_topics ORDER BY sort_order`,
      );
      const intents = await this.q(
        manager,
        `SELECT intent_id, key, name_fa, active, approval_status,
                product_approved_at, requires_review
           FROM service_case.service_intents ORDER BY sort_order`,
      );
      return { topics, intents, catalog_decision: 'BLOCKED_OWNER_DECISION' };
    });
  }

  approveCatalogItem(
    actor: AuthenticatedUser,
    dto: ApproveCatalogItemDto,
  ): Promise<Record<string, unknown>> {
    return Promise.resolve().then(() => {
      this.assertAdmin(actor);
      void dto;
      // K04 remains blocked: no product-owner approval can be invented.
      throw new ServiceUnavailableException(
        'CATALOG_DECISION_PENDING: owner approval required',
      );
    });
  }

  async healthSnapshot(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const db = await this.q(manager, `SELECT 1 AS ok`);
      const count = async (sql: string): Promise<number> =>
        (await this.q(manager, sql))[0]
          ? Number((await this.q(manager, sql))[0].value ?? 0)
          : 0;
      const pendingAcceptance = await count(
        `SELECT count(*)::int AS value FROM service_case.service_cases
          WHERE status='awaiting_assignment'`,
      );
      const openCases = await count(
        `SELECT count(*)::int AS value FROM service_case.service_cases
          WHERE status IN ('accepted','awaiting_patient','in_consultation')`,
      );
      const pendingNotices = await count(
        `SELECT count(*)::int AS value FROM ${LIFECYCLE_SCHEMA}.lifecycle_notices
          WHERE status='pending_template_approval'`,
      );
      const blockedIntegrations = await count(
        `SELECT count(*)::int AS value FROM ${LIFECYCLE_SCHEMA}.integrations
          WHERE status='blocked'`,
      );
      const backupDrills = await count(
        `SELECT count(*)::int AS value FROM ${LIFECYCLE_SCHEMA}.backup_drills
          WHERE result='pass'`,
      );
      return {
        database: db.length ? 'up' : 'down',
        api: 'up',
        pending_acceptance: pendingAcceptance,
        open_cases: openCases,
        pending_notices: pendingNotices,
        blocked_integrations: blockedIntegrations,
        passed_backup_drills: backupDrills,
        monitoring_stack: 'not_configured',
        provider_integrations: 'blocked',
        launch_verdict: 'CONDITIONALLY_READY_SPECIFIC_FEATURES_DISABLED',
        time_source: 'server',
      };
    });
  }

  async listBackupDrills(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT drill_id, source_database, target_database, method, result,
                row_count_before, row_count_after, rpo_minutes, rto_minutes,
                performed_at
           FROM ${LIFECYCLE_SCHEMA}.backup_drills ORDER BY performed_at DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async recordBackupDrill(
    actor: AuthenticatedUser,
    dto: RecordBackupDrillDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.backup_drills
           (drill_id, source_database, target_database, method, result,
            row_count_before, row_count_after, rpo_minutes, rto_minutes,
            evidence, performed_by, performed_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8,
            $9::jsonb, $10::uuid, now())
         RETURNING drill_id, result`,
        [
          dto.sourceDatabase,
          dto.targetDatabase,
          dto.method,
          dto.result,
          dto.rowCountBefore ?? null,
          dto.rowCountAfter ?? null,
          dto.rpoMinutes ?? null,
          dto.rtoMinutes ?? null,
          dto.evidence ?? {},
          actor.user_id,
        ],
      );
      return rows[0] ?? { skipped: true };
    });
  }

  async listWalletHolds(): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT hold_id, case_id, method, amount_minor, status,
                reason_code, created_at, released_at
           FROM consultation_commerce.wallet_holds ORDER BY created_at DESC`,
      );
      return {
        items: rows,
        total: rows.length,
        hold_policy: 'BLOCKED_OWNER_DECISION',
      };
    });
  }

  async createWalletHold(
    actor: AuthenticatedUser,
    dto: CreateWalletHoldDto,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    // K03: architecture is ready, but NO real hold/reserve may be created
    // until the owner approves the hold policy. Fail closed, record intent.
    return this.actor(actor.user_id, async (manager) => {
      const rows = await this.q(
        manager,
        `INSERT INTO consultation_commerce.wallet_holds
           (hold_id, user_id, case_id, method, amount_minor, status,
            policy_snapshot, reason_code, created_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 0,
            'policy_pending', '{}'::jsonb, $4, now())
         ON CONFLICT (case_id) DO UPDATE SET
           reason_code=EXCLUDED.reason_code
         RETURNING hold_id, status`,
        [actor.user_id, dto.caseId, dto.method, dto.reasonCode],
      );
      return {
        ...(rows[0] ?? {}),
        blocked: true,
        decision_key: 'pre_acceptance_hold_management',
        amount_reserved_minor: 0,
      };
    });
  }

  async startChat(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    this.assertProvider(actor);
    return this.service(async (manager) => {
      const policy = await this.policy(manager);
      const now = new Date();
      const caseRows = await this.q(
        manager,
        `SELECT case_id, status, assigned_provider_user_id, chat_started_at,
                chat_expires_at, response_cycle_started_at, response_cycle_due_at
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      const status = str(serviceCase, 'status') ?? '';
      if (
        actor.role === UserRole.PHARMACIST &&
        str(serviceCase, 'assigned_provider_user_id') !== actor.user_id
      )
        throw new ForbiddenException('PROVIDER_NOT_ASSIGNED');
      if (
        !['accepted', 'awaiting_patient', 'in_consultation'].includes(status)
      ) {
        throw new ConflictException('CASE_NOT_OPEN_FOR_CHAT');
      }
      const chatStartedAt = date(serviceCase, 'chat_started_at') ?? now;
      const chatExpiresAt =
        date(serviceCase, 'chat_expires_at') ??
        addHours(now, policy.chat_duration_hours);
      const cycleStartedAt =
        date(serviceCase, 'response_cycle_started_at') ?? now;
      const cycleDueAt =
        date(serviceCase, 'response_cycle_due_at') ??
        addMinutes(now, policy.response_due_minutes);
      if (status === 'accepted') {
        await this.workflow.transition({
          manager,
          caseId,
          to: 'in_consultation',
          actor,
          actorKind: 'provider',
          serviceContext: true,
          chatStartedAt,
          chatExpiresAt,
          responseCycleStartedAt: cycleStartedAt,
          responseCycleDueAt: cycleDueAt,
          auditEvent: 'case.status_changed',
        });
      } else {
        await this.q(
          manager,
          `UPDATE service_case.service_cases
              SET chat_started_at=coalesce(chat_started_at, $2),
                  chat_expires_at=coalesce(chat_expires_at, $3),
                  response_cycle_started_at=coalesce(response_cycle_started_at, $2),
                  response_cycle_due_at=coalesce(response_cycle_due_at, $4)
            WHERE case_id=$1::uuid`,
          [caseId, now, chatExpiresAt, cycleDueAt],
        );
      }
      return {
        case_id: caseId,
        chat_started_at: chatStartedAt,
        chat_expires_at: chatExpiresAt,
        status: status === 'accepted' ? 'in_consultation' : status,
      };
    });
  }

  async requestEnd(
    actor: AuthenticatedUser,
    dto: RequestEndDto,
  ): Promise<Record<string, unknown>> {
    this.assertProvider(actor);
    if (!END_REASON_CODES.includes(dto.reasonCode))
      throw new BadRequestException('INVALID_END_REASON');
    return this.service(async (manager) => {
      const caseRows = await this.q(
        manager,
        `SELECT owner_user_id, assigned_provider_user_id, status
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (
        actor.role === UserRole.PHARMACIST &&
        str(serviceCase, 'assigned_provider_user_id') !== actor.user_id
      )
        throw new ForbiddenException('PROVIDER_NOT_ASSIGNED');
      if (
        !['accepted', 'awaiting_patient', 'in_consultation'].includes(
          str(serviceCase, 'status') ?? '',
        )
      )
        throw new ConflictException('CASE_NOT_OPEN_FOR_END_REQUEST');
      const note = dto.note ? this.encryption.encrypt(dto.note.trim()) : null;
      const rows = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.end_requests
           (case_id, provider_user_id, reason_code, note_encrypted, status, created_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, 'pending', now())
         ON CONFLICT (case_id) WHERE status='pending' DO UPDATE SET
           reason_code=EXCLUDED.reason_code, note_encrypted=EXCLUDED.note_encrypted
         RETURNING end_request_id, reason_code, status`,
        [dto.caseId, actor.user_id, dto.reasonCode, note],
      );
      await this.q(
        manager,
        `UPDATE service_case.service_cases
            SET end_requested_at=now(), end_requested_by=$2::uuid,
                close_reason_code=$3, updated_at=now() WHERE case_id=$1::uuid`,
        [dto.caseId, actor.user_id, dto.reasonCode],
      );
      return rows[0] ?? { skipped: true };
    });
  }

  async getPendingEndRequest(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.service(async (manager) => {
      const caseRows = await this.q(
        manager,
        `SELECT owner_user_id FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(serviceCase, 'owner_user_id') !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      const rows = await this.q(
        manager,
        `SELECT end_request_id, reason_code, status, created_at
           FROM ${LIFECYCLE_SCHEMA}.end_requests
          WHERE case_id=$1::uuid AND status='pending'
          ORDER BY created_at DESC LIMIT 1`,
        [caseId],
      );
      return (
        rows[0] ?? {
          end_request_id: null,
          reason_code: null,
          status: 'none',
          created_at: null,
        }
      );
    });
  }

  async respondEndRequest(
    actor: AuthenticatedUser,
    endRequestId: string,
    dto: RespondEndDto,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.service(async (manager) => {
      const requests = await this.q(
        manager,
        `SELECT * FROM ${LIFECYCLE_SCHEMA}.end_requests
          WHERE end_request_id=$1::uuid AND status='pending'`,
        [endRequestId],
      );
      const request = requests[0];
      if (!request) throw new NotFoundException('END_REQUEST_NOT_FOUND');
      const caseId = str(request, 'case_id');
      if (!caseId) throw new ConflictException('END_REQUEST_INVALID');
      const caseRows = await this.q(
        manager,
        `SELECT owner_user_id, assigned_provider_user_id, close_reason_code, status
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(serviceCase, 'owner_user_id') !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      const policy = await this.policy(manager);
      const now = new Date();
      if (dto.response === 'appeal') {
        if (
          !dto.appealReasonCode ||
          !APPEAL_REASON_CODES.includes(dto.appealReasonCode)
        ) {
          throw new BadRequestException('APPEAL_REASON_REQUIRED');
        }
        await this.q(
          manager,
          `INSERT INTO ${LIFECYCLE_SCHEMA}.appeals
             (case_id, patient_user_id, reason_code, free_text_encrypted, status, created_at)
           VALUES ($1::uuid, $2::uuid, $3, $4, 'open', $5)
           ON CONFLICT (case_id) DO UPDATE SET
             reason_code=EXCLUDED.reason_code, status='open', outcome=NULL, reviewed_at=NULL`,
          [
            caseId,
            actor.user_id,
            dto.appealReasonCode,
            dto.note ? this.encryption.encrypt(dto.note.trim()) : null,
            now,
          ],
        );
        await this.q(
          manager,
          `UPDATE ${LIFECYCLE_SCHEMA}.end_requests
              SET status='appealed', patient_response='appeal', responded_at=$2
            WHERE end_request_id=$1::uuid`,
          [endRequestId, now],
        );
        await this.blockEarning(manager, caseId, 'APPEAL_OPEN');
        return { status: 'appealed', appeal_open: true };
      }
      await this.q(
        manager,
        `UPDATE ${LIFECYCLE_SCHEMA}.end_requests
            SET status='confirmed', patient_response='confirm', responded_at=$2
          WHERE end_request_id=$1::uuid`,
        [endRequestId, now],
      );
      const status = str(serviceCase, 'status') ?? '';
      if (
        !['accepted', 'awaiting_patient', 'in_consultation'].includes(status)
      ) {
        throw new ConflictException('CASE_NOT_OPEN_FOR_CONFIRMATION');
      }
      const appealDeadline = addHours(now, policy.appeal_window_hours);
      const accessExpires = addHours(now, policy.record_access_hours);
      await this.workflow.transition({
        manager,
        caseId,
        to: 'completed',
        skipLegacyCompletionHook: true,
        actor,
        actorKind: 'patient',
        serviceContext: true,
        closedAt: now,
        endConfirmedAt: now,
        appealDeadlineAt: appealDeadline,
        accessExpiresAt: accessExpires,
        closeReasonCode: str(serviceCase, 'close_reason_code') ?? 'ANSWERED',
        autoClosed: false,
        auditEvent: 'case.completed',
      });
      await this.createPendingEarning(
        manager,
        caseId,
        str(serviceCase, 'assigned_provider_user_id'),
        appealDeadline,
        now,
      );
      return {
        status: 'confirmed',
        appeal_deadline_at: appealDeadline,
        access_expires_at: accessExpires,
      };
    });
  }

  private async createPendingEarning(
    manager: EntityManager,
    caseId: string,
    providerUserId: string | null,
    appealDeadline: Date,
    now: Date,
  ): Promise<void> {
    if (!providerUserId) return;
    const settlementDate = await this.nextSettlementDate(
      manager,
      appealDeadline,
    );
    await this.q(
      manager,
      `INSERT INTO consultation_commerce.provider_earnings
         (earning_id, provider_user_id, case_id, amount_minor, rule_snapshot,
          status, appeal_deadline_at, settlement_eligible_at, settlement_date,
          payment_status, hold_reason, closed_at, created_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 0, $3::jsonb,
         'pending', $4, $5, $5, 'blocked', 'APPEAL_WINDOW_OR_SHARE_OPEN', $6, $6)
       ON CONFLICT (case_id) DO UPDATE SET
         status='pending', appeal_deadline_at=EXCLUDED.appeal_deadline_at,
         settlement_eligible_at=EXCLUDED.settlement_eligible_at,
         settlement_date=EXCLUDED.settlement_date,
         payment_status='blocked', hold_reason=EXCLUDED.hold_reason,
         closed_at=EXCLUDED.closed_at`,
      [
        providerUserId,
        caseId,
        {
          provider_share_minor: null,
          share_decision_pending: true,
          source: 'consultation_lifecycle',
        },
        appealDeadline,
        settlementDate,
        now,
      ],
    );
  }

  private async blockEarning(
    manager: EntityManager,
    caseId: string,
    reason: string,
  ): Promise<void> {
    await this.q(
      manager,
      `UPDATE consultation_commerce.provider_earnings
          SET status='blocked', payment_status='blocked', hold_reason=$2,
              settlement_eligible_at=NULL WHERE case_id=$1::uuid`,
      [caseId, reason],
    );
  }

  async createAppeal(
    actor: AuthenticatedUser,
    dto: CreateAppealDto,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT owner_user_id, appeal_deadline_at FROM service_case.service_cases
          WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      const serviceCase = rows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(serviceCase, 'owner_user_id') !== actor.user_id) {
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      }
      const now = new Date();
      const deadline = date(serviceCase, 'appeal_deadline_at');
      if (deadline && now > deadline)
        throw new ConflictException('APPEAL_WINDOW_CLOSED');
      const inserted = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.appeals
           (case_id, patient_user_id, reason_code, free_text_encrypted, status, created_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, 'open', $5)
         ON CONFLICT (case_id) DO UPDATE SET
           reason_code=EXCLUDED.reason_code, free_text_encrypted=EXCLUDED.free_text_encrypted,
           status='open', outcome=NULL, reviewed_at=NULL
         RETURNING appeal_id, status`,
        [
          dto.caseId,
          actor.user_id,
          dto.reasonCode,
          dto.freeText ? this.encryption.encrypt(dto.freeText.trim()) : null,
          now,
        ],
      );
      await this.blockEarning(manager, dto.caseId, 'APPEAL_OPEN');
      return inserted[0] ?? { skipped: true };
    });
  }

  async createSurvey(
    actor: AuthenticatedUser,
    dto: CreateSurveyDto,
  ): Promise<Record<string, unknown>> {
    this.assertPatient(actor);
    return this.service(async (manager) => {
      const caseRows = await this.q(
        manager,
        `SELECT owner_user_id FROM service_case.service_cases
          WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      if (!caseRows.length) throw new NotFoundException('CASE_NOT_FOUND');
      if (str(caseRows[0], 'owner_user_id') !== actor.user_id)
        throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      const inserted = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.surveys
           (case_id, patient_user_id, overall_rating, response_speed_rating,
            behavior_rating, usefulness_rating, comment_encrypted, created_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, now())
         ON CONFLICT (case_id, patient_user_id) DO UPDATE SET
           overall_rating=EXCLUDED.overall_rating,
           response_speed_rating=EXCLUDED.response_speed_rating,
           behavior_rating=EXCLUDED.behavior_rating,
           usefulness_rating=EXCLUDED.usefulness_rating,
           comment_encrypted=EXCLUDED.comment_encrypted
         RETURNING survey_id`,
        [
          dto.caseId,
          actor.user_id,
          dto.overallRating,
          dto.responseSpeedRating,
          dto.behaviorRating,
          dto.usefulnessRating,
          dto.comment ? this.encryption.encrypt(dto.comment.trim()) : null,
        ],
      );
      return {
        survey_id: str(inserted[0], 'survey_id'),
        axes: [...SURVEY_AXES],
      };
    });
  }

  async createReport(
    actor: AuthenticatedUser,
    dto: CreateReportDto,
  ): Promise<Record<string, unknown>> {
    if (
      actor.role !== UserRole.PATIENT &&
      actor.role !== UserRole.PHARMACIST &&
      actor.role !== UserRole.ADMIN &&
      actor.role !== UserRole.SUPER_ADMIN
    )
      throw new ForbiddenException('REPORT_ACTOR_NOT_ALLOWED');
    return this.service(async (manager) => {
      const caseRows = await this.q(
        manager,
        `SELECT owner_user_id, assigned_provider_user_id
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [dto.caseId],
      );
      const serviceCase = caseRows[0];
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      const owner = str(serviceCase, 'owner_user_id');
      const provider = str(serviceCase, 'assigned_provider_user_id');
      const isAdmin =
        actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN;
      if (actor.user_id !== owner && actor.user_id !== provider && !isAdmin)
        throw new ForbiddenException('CROSS_CASE_ACCESS_DENIED');
      if (dto.reportedUserId !== owner && dto.reportedUserId !== provider)
        throw new ForbiddenException('REPORTED_USER_NOT_CASE_PARTICIPANT');
      let reportedMessage: string | null = null;
      if (dto.messageId) {
        const messageRows = await this.q(
          manager,
          `SELECT content_encrypted FROM service_case.messages
            WHERE message_id=$1::uuid AND conversation_id IN (
              SELECT conversation_id FROM service_case.conversations
               WHERE case_id=$2::uuid)`,
          [dto.messageId, dto.caseId],
        );
        if (!messageRows.length)
          throw new ForbiddenException('MESSAGE_NOT_IN_CASE');
        reportedMessage = str(messageRows[0], 'content_encrypted');
      }
      const inserted = await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.reports
           (case_id, reporter_user_id, reporter_role, reported_user_id,
            reason_code, message_id, free_text_encrypted,
            reported_message_encrypted, status, created_at)
         VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6::uuid, $7, $8, 'open', now())
         RETURNING report_id, status`,
        [
          dto.caseId,
          actor.user_id,
          actor.role,
          dto.reportedUserId,
          dto.reasonCode,
          dto.messageId ?? null,
          dto.freeText ? this.encryption.encrypt(dto.freeText.trim()) : null,
          reportedMessage,
        ],
      );
      return inserted[0] ?? { skipped: true };
    });
  }

  async getAccess(
    actor: AuthenticatedUser,
    caseId: string,
  ): Promise<Record<string, unknown>> {
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT owner_user_id, assigned_provider_user_id, closed_at,
                access_expires_at, status
           FROM service_case.service_cases WHERE case_id=$1::uuid`,
        [caseId],
      );
      const row = rows[0];
      if (!row) throw new NotFoundException('CASE_NOT_FOUND');
      const allowed =
        str(row, 'owner_user_id') === actor.user_id ||
        str(row, 'assigned_provider_user_id') === actor.user_id ||
        actor.role === UserRole.ADMIN ||
        actor.role === UserRole.SUPER_ADMIN;
      if (!allowed) throw new ForbiddenException('CROSS_PATIENT_ACCESS_DENIED');
      const expires = date(row, 'access_expires_at');
      const status = str(row, 'status') ?? '';
      return {
        case_id: caseId,
        status,
        closed_at: row.closed_at ?? null,
        access_expires_at: expires ? expires.toISOString() : null,
        accessible: expires
          ? new Date() < expires
          : status !== 'cancelled' && status !== 'refunded',
      };
    });
  }

  async queue(
    actor: AuthenticatedUser,
    status?: string,
  ): Promise<Record<string, unknown>> {
    this.assertProvider(actor);
    return this.pharmacistOps(async (manager) => {
      const params: unknown[] = [actor.user_id];
      let statusClause = '';
      if (status) {
        params.push(status);
        statusClause = `AND c.status=$${params.length}`;
      }
      const rows = await this.q(
        manager,
        `SELECT c.case_id, c.case_number, c.status, c.topic_id, c.intent_id,
                c.acceptance_due_at, c.created_at,
                c.priority, c.assigned_provider_user_id,
                t.key AS topic_key, t.name_fa AS topic_name_fa,
                i.key AS intent_key, i.name_fa AS intent_name_fa
           FROM service_case.service_cases c
           JOIN pharmacist_services.provider_profiles p
             ON p.user_id=$1::uuid
           JOIN auth.users u ON u.user_id=p.user_id
             AND u.status='active' AND u.role='pharmacist'
           JOIN user_profiles.pharmacists ph ON ph.pharmacist_id=p.pharmacist_id
             AND ph.user_id=p.user_id
           LEFT JOIN service_case.service_topics t ON t.topic_id=c.topic_id
           LEFT JOIN service_case.service_intents i ON i.intent_id=c.intent_id
          WHERE (c.status='awaiting_assignment'
                 OR c.assigned_provider_user_id=$1::uuid)
            AND (c.topic_id IS NULL
                 OR (t.active=true AND t.approval_status='product_approved'))
            AND (c.intent_id IS NULL
                 OR (i.active=true AND i.approval_status='product_approved'))
            AND (
              (c.topic_id IS NULL AND c.intent_id IS NULL
               AND p.free_form_enabled=true)
              OR EXISTS (
                SELECT 1 FROM pharmacist_services.capabilities cap
                 WHERE cap.provider_profile_id=p.provider_profile_id
                   AND cap.active=true
                   AND (cap.topic_id IS NULL OR cap.topic_id=c.topic_id)
                   AND (cap.intent_id IS NULL OR cap.intent_id=c.intent_id)
              )
            )
            AND p.accepting_cases=true
            AND p.verification_status='verified'
            AND EXISTS (
              SELECT 1 FROM pharmacist_services.credentials cred
               WHERE cred.provider_profile_id=p.provider_profile_id
                 AND cred.verification_status='verified'
            )
            AND EXISTS (
              SELECT 1 FROM pharmacist_services.availability a
               WHERE a.provider_profile_id=p.provider_profile_id
                 AND a.weekday = EXTRACT(DOW FROM (now() AT TIME ZONE 'Asia/Tehran'))::int
                 AND (EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Tehran'))*60
                      + EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Asia/Tehran')))::int
                     BETWEEN a.start_minute AND a.end_minute - 1
            ) ${statusClause}
          ORDER BY c.created_at DESC LIMIT 100`,
        params,
      );
      const items = rows.map((row) => {
        // F-002 containment: a queue is NOT a clinical-content API. There is
        // no approved case-scoped consent contract for disclosing questions
        // here, so never fetch or decrypt one, including assigned cases.
        // Keep the nullable key for existing clients; content access must use
        // a separately authorized case endpoint, not this metadata list.
        return {
          case_id: str(row, 'case_id'),
          case_number: str(row, 'case_number'),
          status: str(row, 'status'),
          topic_id: str(row, 'topic_id'),
          topic_key: str(row, 'topic_key'),
          topic_name_fa: str(row, 'topic_name_fa'),
          intent_id: str(row, 'intent_id'),
          intent_key: str(row, 'intent_key'),
          intent_name_fa: str(row, 'intent_name_fa'),
          priority: str(row, 'priority'),
          acceptance_due_at: row.acceptance_due_at ?? null,
          created_at: row.created_at ?? null,
          assigned_provider_user_id: str(row, 'assigned_provider_user_id'),
          question: null,
          capability_verified: true,
          catalog_product_approved: true,
        };
      });
      return { items, total: items.length };
    });
  }

  async listEndRequests(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT end_request_id, case_id, provider_user_id, reason_code,
                status, patient_response, created_at
           FROM ${LIFECYCLE_SCHEMA}.end_requests ORDER BY created_at DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async endReasonReport(
    actor: AuthenticatedUser,
    from?: string,
    to?: string,
    reasonCode?: string,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT coalesce(close_reason_code,'UNSET') AS reason_code, count(*)::int AS count
           FROM service_case.service_cases
          WHERE closed_at IS NOT NULL
            AND ($1::timestamptz IS NULL OR closed_at >= $1::timestamptz)
            AND ($2::timestamptz IS NULL OR closed_at <= $2::timestamptz)
            AND ($3::varchar IS NULL OR close_reason_code = $3)
          GROUP BY 1 ORDER BY 1`,
        [from ?? null, to ?? null, reasonCode ?? null],
      );
      return {
        items: rows,
        filters: {
          from: from ?? null,
          to: to ?? null,
          reasonCode: reasonCode ?? null,
        },
      };
    });
  }

  async listAppeals(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT appeal_id, case_id, patient_user_id, reason_code, status,
                outcome, reviewer_user_id, created_at
           FROM ${LIFECYCLE_SCHEMA}.appeals ORDER BY created_at DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async reviewAppeal(
    actor: AuthenticatedUser,
    appealId: string,
    dto: ReviewAppealLaunchDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const now = new Date();
      const workflowStatus =
        dto.outcome === 'NEEDS_MORE_INFO' ? 'needs_more_information' : 'closed';
      const rows = await this.q(
        manager,
        `UPDATE ${LIFECYCLE_SCHEMA}.appeals
            SET status='reviewed', outcome=$2, reviewer_user_id=$3::uuid,
                review_notes_encrypted=$4, reviewed_at=$5,
                workflow_status=$6, criteria_version=$7,
                reviewer_role='ADMIN_GENERAL',
                patient_visible_reason_encrypted=$8,
                support_ticket_id=$9::uuid,
                closed_at=CASE WHEN $6='closed' THEN $5 ELSE NULL END
          WHERE appeal_id=$1::uuid RETURNING case_id, outcome, workflow_status`,
        [
          appealId,
          dto.outcome,
          actor.user_id,
          dto.reviewNotes
            ? this.encryption.encrypt(dto.reviewNotes.trim())
            : null,
          now,
          workflowStatus,
          dto.criteriaVersion ?? 'pending_owner_decision',
          dto.patientVisibleReason
            ? this.encryption.encrypt(dto.patientVisibleReason.trim())
            : dto.reviewNotes
              ? this.encryption.encrypt(dto.reviewNotes.trim())
              : null,
          dto.supportTicketId ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new NotFoundException('APPEAL_NOT_FOUND');
      const caseId = str(row, 'case_id');
      const outcome = str(row, 'outcome') as AppealOutcome | null;
      if (!caseId) throw new ConflictException('APPEAL_INVALID');
      if (outcome === 'CONFIRMED_FULL' || outcome === 'CONFIRMED_PARTIAL') {
        await this.q(
          manager,
          `UPDATE consultation_commerce.provider_earnings
              SET status='forfeited', payment_status='blocked', hold_reason='APPEAL_CONFIRMED'
            WHERE case_id=$1::uuid`,
          [caseId],
        );
        await this.refundCase(manager, caseId, 'APPEAL_CONFIRMED', now);
      } else if (outcome === 'REJECTED') {
        await this.q(
          manager,
          `UPDATE consultation_commerce.provider_earnings
              SET status='settleable', payment_status='unpaid', hold_reason=NULL,
                  settlement_date=$2
            WHERE case_id=$1::uuid AND status='blocked' AND amount_minor > 0
              AND coalesce((rule_snapshot->>'share_decision_pending')::boolean, false) = false`,
          [caseId, await this.nextSettlementDate(manager, now)],
        );
      }
      await this.q(
        manager,
        `UPDATE ${LIFECYCLE_SCHEMA}.end_requests
            SET status='reviewed', responded_at=$2
          WHERE case_id=$1::uuid AND status IN ('pending','appealed')`,
        [caseId, now],
      );
      return {
        ...row,
        criteria_decision: 'BLOCKED_OWNER_DECISION',
        support_ticket_linked: Boolean(dto.supportTicketId),
      };
    });
  }

  private async refundCase(
    manager: EntityManager,
    caseId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    const orders = await this.q(
      manager,
      `SELECT * FROM consultation_commerce.consultation_orders WHERE case_id=$1::uuid`,
      [caseId],
    );
    const order = orders[0];
    if (!order || str(order, 'status') !== 'entitlement_consumed') return;
    const method = str(order, 'method') ?? '';
    const amount = num(order, 'amount_minor') ?? 0;
    const userId = str(order, 'user_id');
    const idempotencyKey = str(order, 'idempotency_key') ?? '';
    const orderId = str(order, 'order_id');
    if (!userId || !orderId) return;
    const refundKey = `refund:${idempotencyKey}:${reason}`;
    let result = 'credited';
    let blockedReason: string | null = null;

    if (method === 'cash' || method === 'compensatory') {
      const field = method === 'cash' ? 'cash_minor' : 'compensatory_minor';
      await this.q(
        manager,
        `UPDATE consultation_commerce.user_wallets
            SET ${field}=${field}+$2::bigint, updated_at=$3 WHERE user_id=$1::uuid`,
        [userId, amount, now],
      );
      await this.q(
        manager,
        `INSERT INTO consultation_commerce.wallet_ledger_entries
           (entry_id, wallet_id, user_id, balance_type, direction, amount_minor,
            reason, reference_type, reference_id, idempotency_key, policy_snapshot, created_at)
         SELECT gen_random_uuid(), wallet_id, $1::uuid, $2, 'credit', $3,
           $4, 'consultation_refund', NULL, $5, '{}'::jsonb, $6
           FROM consultation_commerce.user_wallets WHERE user_id=$1::uuid
         ON CONFLICT DO NOTHING`,
        [userId, method, amount, reason, `ledger:${refundKey}`, now],
      );
    } else if (method === 'free_trial') {
      await this.q(
        manager,
        `UPDATE consultation_commerce.free_trial_quotas
            SET remaining_count=least(initial_count, remaining_count+1)
          WHERE user_id=$1::uuid AND wiped_by_pro=false`,
        [userId],
      );
    } else if (method === 'pro_quota') {
      const subRows = await this.q(
        manager,
        `SELECT s.subscription_id, s.status, s.ends_at, s.quota_used,
                q.consumption_id, q.restored_at
           FROM consultation_commerce.quota_consumptions q
           JOIN consultation_commerce.user_subscriptions s
             ON s.subscription_id=q.subscription_id
          WHERE q.case_id=$1::uuid`,
        [caseId],
      );
      const sub = subRows[0];
      if (!sub || str(sub, 'restored_at')) {
        // already restored or no consumption: idempotent no-op
      } else if (
        str(sub, 'status') === 'active' &&
        date(sub, 'ends_at') &&
        (date(sub, 'ends_at') as Date).getTime() > now.getTime()
      ) {
        await this.q(
          manager,
          `UPDATE consultation_commerce.user_subscriptions
              SET quota_used=greatest(0, quota_used-1)
            WHERE subscription_id=$1::uuid`,
          [str(sub, 'subscription_id')],
        );
        await this.q(
          manager,
          `UPDATE consultation_commerce.quota_consumptions
              SET restored_at=$2 WHERE consumption_id=$1::uuid`,
          [str(sub, 'consumption_id'), now],
        );
      } else {
        // K14: compensation after expiry is an OWNER decision, not invented.
        result = 'blocked_owner_decision';
        blockedReason = 'PRO_QUOTA_COMPENSATION_AFTER_EXPIRY_PENDING';
      }
    }

    await this.q(
      manager,
      `INSERT INTO consultation_commerce.consultation_refunds
         (refund_id, order_id, case_id, method, result, amount_minor, reason,
          approved_by, automatic, idempotency_key, reason_code, actor_user_id,
          order_snapshot, case_id_snapshot, created_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6,
          $7::uuid, true, $8, $9, $7::uuid, $10::jsonb, $2::uuid, $11)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        orderId,
        caseId,
        method,
        result,
        amount || null,
        blockedReason ?? reason,
        SYSTEM_ACTOR,
        refundKey,
        reason,
        {
          status: str(order, 'status'),
          price_snapshot: record(order, 'price_snapshot'),
        },
        now,
      ],
    );
    await this.q(
      manager,
      `UPDATE consultation_commerce.consultation_orders
          SET status=$2 WHERE order_id=$1::uuid`,
      [orderId, result === 'credited' ? 'refunded' : 'refund_blocked_decision'],
    );
  }

  async listSurveys(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT survey_id, case_id, overall_rating, response_speed_rating,
                behavior_rating, usefulness_rating, created_at
           FROM ${LIFECYCLE_SCHEMA}.surveys ORDER BY created_at DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async listReports(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT report_id, case_id, reporter_role, reason_code, status,
                resolution, created_at
           FROM ${LIFECYCLE_SCHEMA}.reports ORDER BY created_at DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async resolveReport(
    actor: AuthenticatedUser,
    reportId: string,
    dto: ResolveReportLaunchDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `UPDATE ${LIFECYCLE_SCHEMA}.reports
            SET status='resolved', resolution=$2, reviewer_user_id=$3::uuid,
                resolved_at=now(), action_taken=$2,
                support_ticket_id=$4::uuid
          WHERE report_id=$1::uuid
          RETURNING report_id, case_id, reported_user_id, resolution`,
        [reportId, dto.resolution, actor.user_id, dto.supportTicketId ?? null],
      );
      if (!rows.length) throw new NotFoundException('REPORT_NOT_FOUND');
      const row = rows[0];
      await this.q(
        manager,
        `INSERT INTO ${LIFECYCLE_SCHEMA}.report_actions
           (action_id, report_id, target_user_id, action_type, reason_code,
            created_by, created_at, expires_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4,
            $5::uuid, now(), $6::timestamptz)
         ON CONFLICT DO NOTHING`,
        [
          reportId,
          str(row, 'reported_user_id'),
          dto.resolution,
          'REPORT_RESOLUTION',
          actor.user_id,
          dto.expiresAt ?? null,
        ],
      );
      return {
        ...row,
        enforcement: 'POLICY_PENDING_NO_AUTOMATIC_SUSPENSION',
        patient_visible_reason: dto.patientVisibleReason ?? null,
      };
    });
  }

  async financialReport(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT earning_id, case_id, provider_user_id, amount_minor, status,
                appeal_deadline_at, settlement_eligible_at, settlement_date,
                payment_status, hold_reason, closed_at
           FROM consultation_commerce.provider_earnings
          ORDER BY closed_at DESC NULLS LAST`,
      );
      const subRows = await this.q(
        manager,
        `SELECT coalesce(sum((plan_snapshot->>'price_minor')::bigint), 0)::bigint
                AS subscription_revenue_minor,
                count(*)::int AS subscription_count
           FROM consultation_commerce.user_subscriptions`,
      );
      const earningsRows = await this.q(
        manager,
        `SELECT coalesce(sum(amount_minor), 0)::bigint AS provider_earnings_total_minor
           FROM consultation_commerce.provider_earnings
          WHERE amount_minor > 0`,
      );
      const sub = subRows[0];
      const earnings = earningsRows[0];
      return {
        items: rows,
        total: rows.length,
        subscription_revenue_minor: num(sub, 'subscription_revenue_minor') ?? 0,
        subscription_count: num(sub, 'subscription_count') ?? 0,
        provider_earnings_total_minor:
          num(earnings, 'provider_earnings_total_minor') ?? 0,
        pro_plan_price_decision: 'BLOCKED_OWNER_DECISION',
        provider_platform_share_decision: 'BLOCKED_OWNER_DECISION',
        note: 'Subscription revenue is derived from server-stored plan snapshots only; no price is invented.',
      };
    });
  }

  async listSettlements(
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const rows = await this.q(
        manager,
        `SELECT run_id, provider_user_id, period_start, period_end, gross_minor,
                reserved_minor, settleable_minor, status, scheduled_for,
                appeal_hold_until, payment_reference
           FROM consultation_commerce.settlement_runs ORDER BY period_end DESC`,
      );
      return { items: rows, total: rows.length };
    });
  }

  async confirmSettlement(
    actor: AuthenticatedUser,
    dto: ConfirmSettlementLaunchDto,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    return this.service(async (manager) => {
      const now = new Date();
      const rows = await this.q(
        manager,
        `UPDATE consultation_commerce.settlement_runs
            SET status='paid', payment_reference=$2, confirmed_by=$3::uuid,
                confirmed_at=$4, payment_document=$5, tracking_number=$6,
                approved_by=$3::uuid, approved_at=$4
          WHERE run_id=$1::uuid AND status='approved'
          RETURNING run_id, status, payment_reference, payment_document,
                    tracking_number`,
        [
          dto.runId,
          dto.paymentReference,
          actor.user_id,
          now,
          dto.paymentDocument ?? null,
          dto.trackingNumber ?? null,
        ],
      );
      if (!rows.length)
        throw new ConflictException('SETTLEMENT_RUN_NOT_APPROVED');
      await this.q(
        manager,
        `UPDATE consultation_commerce.provider_earnings
            SET status='paid', payment_status='paid',
                settlement_run_id=$2::uuid, paid_at=$3
          WHERE settlement_date <= $3 AND status='settleable'`,
        [now, dto.runId, now],
      );
      return rows[0];
    });
  }

  /** Server-time scheduler. No client clock is trusted. */
  async sweep(nowInput: Date = new Date()): Promise<Record<string, unknown>> {
    const now = nowInput;
    return this.service(async (manager) => {
      const policy = await this.policy(manager);
      const accessExpires = addHours(now, policy.record_access_hours);
      const appealDeadline = addHours(now, policy.appeal_window_hours);

      const acceptanceRows = await this.q(
        manager,
        `SELECT case_id, owner_user_id FROM service_case.service_cases
          WHERE status='awaiting_assignment' AND acceptance_due_at IS NOT NULL
            AND acceptance_due_at < $1 AND acceptance_expired_at IS NULL`,
        [now],
      );
      for (const row of acceptanceRows) {
        const caseId = str(row, 'case_id');
        const owner = str(row, 'owner_user_id');
        if (!caseId || !owner) continue;
        await this.workflow.transition({
          manager,
          caseId,
          to: 'cancelled',
          actor: SYSTEM_USER,
          actorKind: 'system',
          serviceContext: true,
          closedAt: now,
          acceptanceExpiredAt: now,
          appealDeadlineAt: appealDeadline,
          accessExpiresAt: accessExpires,
          autoClosed: true,
          auditEvent: 'case.acceptance_expired',
        });
        await this.q(
          manager,
          `UPDATE consultation_commerce.consultation_orders
              SET status='cancelled_no_charge'
            WHERE case_id=$1::uuid AND status='pending_acceptance'`,
          [caseId],
        );
        await this.notice(
          manager,
          caseId,
          owner,
          'case.acceptance_expired',
          now,
        );
      }

      const warningRows = await this.q(
        manager,
        `SELECT case_id, owner_user_id, assigned_provider_user_id
           FROM service_case.service_cases
          WHERE chat_expires_at IS NOT NULL AND chat_expires_at > $1
            AND chat_expires_at <= $2
            AND status IN ('accepted','awaiting_patient','in_consultation')
            AND closed_at IS NULL`,
        [now, addMinutes(now, policy.chat_warning_minutes)],
      );
      for (const row of warningRows) {
        const caseId = str(row, 'case_id');
        const owner = str(row, 'owner_user_id');
        const provider = str(row, 'assigned_provider_user_id');
        if (caseId && owner)
          await this.notice(
            manager,
            caseId,
            owner,
            'chat.one_hour_warning',
            now,
          );
        if (caseId && provider)
          await this.notice(
            manager,
            caseId,
            provider,
            'chat.one_hour_warning',
            now,
          );
      }

      const responseBreaches = await this.q(
        manager,
        `SELECT case_id, owner_user_id FROM service_case.service_cases
          WHERE response_cycle_due_at IS NOT NULL AND response_cycle_due_at < $1
            AND closed_at IS NULL
            AND status IN ('accepted','awaiting_patient','in_consultation')
            AND (last_provider_response_at IS NULL
                 OR last_provider_response_at < response_cycle_started_at)`,
        [now],
      );
      for (const row of responseBreaches) {
        const caseId = str(row, 'case_id');
        const owner = str(row, 'owner_user_id');
        if (!caseId || !owner) continue;
        await this.workflow.transition({
          manager,
          caseId,
          to: 'cancelled',
          actor: SYSTEM_USER,
          actorKind: 'system',
          serviceContext: true,
          closedAt: now,
          closeReasonCode: 'OTHER',
          closeReasonNote: 'PROVIDER_RESPONSE_SLA_BREACH',
          appealDeadlineAt: appealDeadline,
          accessExpiresAt: accessExpires,
          autoClosed: true,
          auditEvent: 'case.provider_sla_breached',
        });
        await this.q(
          manager,
          `UPDATE consultation_commerce.provider_earnings
              SET status='forfeited', payment_status='blocked',
                  hold_reason='PROVIDER_RESPONSE_SLA_BREACH' WHERE case_id=$1::uuid`,
          [caseId],
        );
        await this.refundCase(
          manager,
          caseId,
          'PROVIDER_RESPONSE_SLA_BREACH',
          now,
        );
        await this.notice(
          manager,
          caseId,
          owner,
          'case.provider_sla_breached',
          now,
        );
      }

      const chatClosed = await this.q(
        manager,
        `SELECT case_id, owner_user_id, assigned_provider_user_id
           FROM service_case.service_cases
          WHERE chat_expires_at IS NOT NULL AND chat_expires_at <= $1
            AND closed_at IS NULL
            AND status IN ('accepted','awaiting_patient','in_consultation')`,
        [now],
      );
      for (const row of chatClosed) {
        const caseId = str(row, 'case_id');
        const owner = str(row, 'owner_user_id');
        const provider = str(row, 'assigned_provider_user_id');
        if (!caseId || !owner) continue;
        await this.workflow.transition({
          manager,
          caseId,
          to: 'completed',
          skipLegacyCompletionHook: true,
          actor: SYSTEM_USER,
          actorKind: 'system',
          serviceContext: true,
          closedAt: now,
          appealDeadlineAt: appealDeadline,
          accessExpiresAt: accessExpires,
          autoClosed: true,
          auditEvent: 'chat.auto_closed',
        });
        await this.createPendingEarning(
          manager,
          caseId,
          provider,
          appealDeadline,
          now,
        );
        await this.notice(manager, caseId, owner, 'chat.auto_closed_24h', now);
      }

      const settlementDate = await this.nextSettlementDate(manager, now);
      const released = await this.q(
        manager,
        `UPDATE consultation_commerce.provider_earnings pe
            SET status='settleable', payment_status='unpaid', hold_reason=NULL,
                settlement_date=$2
          WHERE pe.status IN ('pending','blocked') AND pe.amount_minor > 0
            AND coalesce((pe.rule_snapshot->>'share_decision_pending')::boolean, false) = false
            AND pe.appeal_deadline_at IS NOT NULL AND pe.appeal_deadline_at < $1
            AND NOT EXISTS (
              SELECT 1 FROM ${LIFECYCLE_SCHEMA}.appeals a
               WHERE a.case_id=pe.case_id AND a.status='open')
          RETURNING earning_id`,
        [now, settlementDate],
      );

      return {
        server_time: now.toISOString(),
        acceptance_expired: acceptanceRows.length,
        one_hour_warnings: warningRows.length,
        response_sla_breaches: responseBreaches.length,
        chats_auto_closed: chatClosed.length,
        earnings_released: released.length,
      };
    });
  }

  private async notice(
    manager: EntityManager,
    caseId: string,
    recipient: string,
    eventType: string,
    now: Date,
  ): Promise<void> {
    // Notification templates/locale are OPEN. Persist an auditable, pending
    // lifecycle notice only; never fabricate a sent notification.
    await this.q(
      manager,
      `INSERT INTO ${LIFECYCLE_SCHEMA}.lifecycle_notices
         (case_id, recipient_user_id, event_type, dedupe_key, payload, status, created_at)
       VALUES ($3::uuid, $4::uuid, $1, $2, $5::jsonb, 'pending_template_approval', $6)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        eventType,
        `${caseId}:${eventType}:${recipient}:${now.toISOString().slice(0, 16)}`,
        caseId,
        recipient,
        { case_id: caseId, event_type: eventType },
        now,
      ],
    );
  }
}
