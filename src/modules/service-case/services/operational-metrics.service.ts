import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { RlsContextService } from '../../security/services/rls-context.service';
import { OperationalMetricCounter } from '../entities/hardening.entity';

/**
 * Durable, bounded-cardinality integer counters. Metric KEYS are a closed
 * registry; no patient/case/message IDs, PHI, tokens or high-cardinality labels
 * are accepted. Thresholds/alerts remain an operational approval (D-12).
 */
export const METRIC_KEYS = [
  'case.created',
  'case.submitted',
  'case.transition',
  'case.transition_failed',
  'case.unassigned',
  'case.pending_acceptance',
  'case.processing_time_ms',
  'case.accepted',
  'case.completed',
  'assignment.attempt',
  'assignment.failure',
  'assignment.offer_expired',
  'assignment.accepted',
  'assignment.rejected',
  'assignment.no_eligible',
  'pharmacist.first_response',
  'pharmacist.final_response',
  'sla.warning',
  'sla.breached',
  'sla.expired',
  'sla.state_change',
  'payment.initiated',
  'payment.succeeded',
  'payment.failed',
  'payment.pending',
  'payment.verification_failed',
  'payment.callback_failed',
  'payment.callback_conflict',
  'payment.reconciliation',
  'payment.expired',
  'payment.state_inconsistency',
  'refund.requested',
  'refund.succeeded',
  'refund.failed',
  'refund.state_inconsistency',
  'refund.denied',
  'attachment.uploaded',
  'attachment.scan_pending',
  'attachment.scanning',
  'attachment.clean',
  'attachment.scan_failed',
  'attachment.rejected',
  'attachment.quarantined',
  'attachment.download_denied',
  'attachment.crypto_rotated',
  'outbox.pending',
  'outbox.sent',
  'outbox.failed',
  'outbox.dead_letter',
  'outbox.lease_recovered',
  'outbox.duplicate',
  'outbox.unsupported_event',
  'notification.failed',
  'notification.latency_ms',
  'notification.template_missing',
  'notification.provider_failure',
  'worker.failure',
  'worker.health',
  'worker.retry',
  'policy.validation_failed',
  'policy.missing',
  'policy.not_effective',
  'consent.granted',
  'consent.revoked',
  'consent.expired',
  'consent.denied',
  'consent.implicit_access_denied',
  'capability.denied',
  'health_record.denied',
  'api.error_rate',
  'api.validation_failed',
  'db.transaction_failure',
  'db.readiness',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

const METRIC_KEY_PATTERN = /^[a-z][a-z0-9_.]*$/;

@Injectable()
export class OperationalMetricsService {
  constructor(private readonly rls: RlsContextService) {}

  private assertKey(key: string): asserts key is MetricKey {
    if (!(METRIC_KEYS as readonly string[]).includes(key)) {
      throw new BadRequestException(`UNKNOWN_METRIC_KEY: ${key}`);
    }
    if (!METRIC_KEY_PATTERN.test(key)) {
      throw new BadRequestException('HIGH_CARDINALITY_METRIC_KEY_REJECTED');
    }
  }

  async increment(
    manager: EntityManager | undefined,
    key: MetricKey,
    amount = 1,
  ): Promise<void> {
    this.assertKey(key);
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new BadRequestException('INVALID_METRIC_INCREMENT');
    }
    const run = async (m: EntityManager): Promise<void> => {
      // Operational counters are a named service-context table, not an
      // owner-scoped row. Temporarily use the allowlisted service context on
      // this SAME transaction and restore the caller's actor context before
      // returning. RLS remains enabled and no policy is disabled.
      const [before] = await m.query<
        Array<{
          user_id: string;
          service: string;
          role: string;
          permissions: string;
        }>
      >(
        `SELECT current_setting('app.user_id',true) user_id,
                current_setting('app.rls_service',true) service,
                current_setting('app.rls_actor_role',true) role,
                current_setting('app.rls_permissions',true) permissions`,
      );
      await m.query(
        `SELECT set_config('app.user_id','',true),
                set_config('app.rls_actor_role','',true),
                set_config('app.rls_permissions','',true),
                set_config('app.rls_service','pharmacist-ops',true)`,
      );
      try {
        const repo = m.getRepository(OperationalMetricCounter);
        const row = await repo.findOne({ where: { metric_key: key } });
        if (row) {
          row.value = Number(row.value) + amount;
          row.updated_at = new Date();
          await repo.save(row);
        } else {
          await repo.save(
            repo.create({
              metric_key: key,
              value: amount,
              updated_at: new Date(),
            }),
          );
        }
      } finally {
        await m.query(
          `SELECT set_config('app.user_id',$1,true),
                  set_config('app.rls_actor_role',$2,true),
                  set_config('app.rls_permissions',$3,true),
                  set_config('app.rls_service',$4,true)`,
          [
            before?.user_id ?? '',
            before?.role ?? '',
            before?.permissions ?? '',
            before?.service ?? '',
          ],
        );
      }
    };
    if (manager) return run(manager);
    await this.rls.withService('pharmacist-ops', run);
  }

  async snapshot(): Promise<{
    counts: Record<string, number>;
    updated_at: string;
  }> {
    const rows = await this.rls.withService('pharmacist-ops', (manager) =>
      manager.getRepository(OperationalMetricCounter).find(),
    );
    return {
      counts: Object.fromEntries(
        rows.map((row) => [row.metric_key, Number(row.value)]),
      ),
      updated_at: new Date().toISOString(),
    };
  }
}
