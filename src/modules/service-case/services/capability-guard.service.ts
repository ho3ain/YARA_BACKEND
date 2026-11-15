import { Injectable, NotImplementedException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CapabilityDenial,
  OUT_OF_SCOPE_CAPABILITIES,
  type OutOfScopeCapability,
} from '../entities/hardening.entity';
import { ServiceCase } from '../entities/service-case.entity';
import { OperationalMetricsService } from './operational-metrics.service';
import { StructuredLogService } from './structured-log.service';
import { safeMetadata, scopedKey } from './helpers';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SUPPORTED_SPRINT1_SERVICE_TYPES = [
  'text_consultation',
  'subscription',
] as const;
export const UNSUPPORTED_SERVICE_TYPE_CAPABILITY: Record<
  string,
  OutOfScopeCapability
> = {
  medication_review: 'medication_review',
  realtime_consultation: 'realtime_messaging',
  voice_consultation: 'voice_consultation',
  video_consultation: 'video_consultation',
};
export const UNSUPPORTED_EVENT_PATTERNS: ReadonlyArray<
  [RegExp, OutOfScopeCapability]
> = [
  [/medication.?review/i, 'medication_review'],
  [/realtime|websocket|socket/i, 'realtime_messaging'],
  [/voice/i, 'voice_consultation'],
  [/video/i, 'video_consultation'],
  [/health.?record/i, 'health_record_read'],
];
export const ALLOWED_EVENT_PREFIXES = [
  'case',
  'payment',
  'refund',
  'message',
  'attachment',
  'consent',
  'sla',
  'outbox',
  'notification',
  'assignment',
  'pharmacist',
  'patient',
  'final_answer',
  'additional_information',
  'administrative_override',
  'feedback',
  'subscription',
  'pro',
  'trial',
  'commerce',
  'wallet',
  'settlement',
  'incident',
  'admin_policy',
  'safety',
  'care_request',
  'matching',
  'care_match',
  'care_assignment',
  'booking',
  'payout',
  // Phase 5 — Consultation Lifecycle & Communication
  'session',
  'conversation',
  'clinical_record',
  'referral',
  'follow_up',
  'call',
  // Phase 6 — Care Community Foundation
  'community',
  'membership',
  'invitation',
  'follow',
  'post',
  'comment',
  'report',
  'moderation',
] as const;

export interface CapabilityContext {
  caseId?: string | null;
  correlationId?: string | null;
  source?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Server-side, default-deny boundary for Sprint 1 out-of-scope capabilities.
 * There is NO feature flag: unsupported capabilities are rejected and audited
 * for every actor, including admins and background contexts.
 */
@Injectable()
export class CapabilityGuardService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly metrics: OperationalMetricsService,
    private readonly logs: StructuredLogService,
  ) {}

  static isOutOfScope(capability: string): capability is OutOfScopeCapability {
    return (OUT_OF_SCOPE_CAPABILITIES as readonly string[]).includes(
      capability,
    );
  }

  private async deny(
    capability: OutOfScopeCapability,
    actor: AuthenticatedUser,
    context: CapabilityContext,
    manager?: EntityManager,
  ): Promise<never> {
    void this.dataSource;
    const dedupeKey = scopedKey([
      'capability',
      capability,
      actor.user_id,
      context.caseId ?? '-',
      context.correlationId ?? '-',
    ]);
    const run = async (m: EntityManager): Promise<void> => {
      const repo = m.getRepository(CapabilityDenial);
      const existing = await repo.findOne({ where: { dedupe_key: dedupeKey } });
      let persistedCaseId: string | null =
        context.caseId && UUID_RE.test(context.caseId) ? context.caseId : null;
      if (persistedCaseId) {
        const serviceCase = await m
          .getRepository(ServiceCase)
          .findOne({ where: { case_id: persistedCaseId } });
        if (!serviceCase) {
          persistedCaseId = null;
        }
      }
      const denialMetadata = safeMetadata({
        ...(context.metadata ?? {}),
        ...(context.caseId && !persistedCaseId
          ? { requested_case_id: context.caseId }
          : {}),
      });
      if (!existing) {
        await repo.save(
          repo.create({
            dedupe_key: dedupeKey,
            capability,
            actor_user_id: actor.user_id,
            case_id: persistedCaseId,
            reason_code: 'CAPABILITY_OUT_OF_SCOPE',
            source: context.source ?? 'server_guard',
            correlation_id: context.correlationId ?? null,
            metadata: denialMetadata,
          }),
        );
      }
      await this.audit.log({
        entityManager: m,
        entityType: 'capability_denial',
        entityId: randomUUID(),
        action: 'capability.denied',
        userId: actor.user_id,
        correlationId: context.correlationId ?? undefined,
        payload: safeMetadata({
          capability,
          reason_code: 'CAPABILITY_OUT_OF_SCOPE',
          case_id: persistedCaseId,
          ...(context.caseId && !persistedCaseId
            ? { requested_case_id: context.caseId }
            : {}),
        }),
      });
      await this.metrics.increment(m, 'capability.denied');
    };
    if (manager) await run(manager);
    else await this.rls.withService('pharmacist-ops', run);
    this.logs.warn({
      event: 'capability.denied',
      caseId: context.caseId ?? null,
      correlationId: context.correlationId ?? null,
      worker: context.source ?? null,
      capability,
    });
    throw new NotImplementedException({
      error_code: 'CAPABILITY_OUT_OF_SCOPE',
      message: `Capability is outside Sprint 1 scope: ${capability}`,
      details: { capability },
    });
  }

  async assertSupported(
    capability: string,
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<void> {
    if (CapabilityGuardService.isOutOfScope(capability)) {
      await this.deny(capability, actor, context, manager);
    }
  }

  async assertServiceTypeSupported(
    serviceTypeKey: string,
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<void> {
    if (
      (SUPPORTED_SPRINT1_SERVICE_TYPES as readonly string[]).includes(
        serviceTypeKey,
      )
    )
      return;
    const capability =
      UNSUPPORTED_SERVICE_TYPE_CAPABILITY[serviceTypeKey] ??
      'unregistered_service_type';
    await this.deny(
      capability,
      actor,
      { ...context, metadata: { service_type_key: serviceTypeKey } },
      manager,
    );
  }

  async assertEventTypeSupported(
    eventType: string,
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<void> {
    for (const [pattern, capability] of UNSUPPORTED_EVENT_PATTERNS) {
      if (pattern.test(eventType)) {
        await this.deny(
          capability,
          actor,
          { ...context, metadata: { event_type: eventType } },
          manager,
        );
      }
    }
    const prefix = eventType.split('.')[0];
    if (!(ALLOWED_EVENT_PREFIXES as readonly string[]).includes(prefix)) {
      await this.deny(
        'unsupported_event_type',
        actor,
        { ...context, metadata: { event_type: eventType } },
        manager,
      );
    }
  }
}

/** Explicit D-10 boundary. No Health Record API is created. */
@Injectable()
export class HealthRecordBoundaryService {
  constructor(private readonly guard: CapabilityGuardService) {}

  async assertNoHealthRecordAccess(
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<never> {
    await this.guard.assertSupported(
      'health_record_read',
      actor,
      {
        ...context,
        source: 'health_record_boundary',
      },
      manager,
    );
    throw new NotImplementedException('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE');
  }
}
