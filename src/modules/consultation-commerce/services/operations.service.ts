import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';

import {
  AdminActionLog,
  IncidentAction,
  OperationsIncident,
} from '../entities/commerce.entity';
import { safeCommerceMetadata } from './helpers';

export interface IncidentInput {
  domain: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  impact: string;
  owner: string;
  correlationType?: string | null;
  correlationId?: string | null;
  now?: Date;
}

/** §11: YARA-owned operations centre. No external monitoring provider needed. */
@Injectable()
export class OperationsService {
  private incidents(manager: EntityManager): Repository<OperationsIncident> {
    return manager.getRepository(OperationsIncident);
  }

  private actions(manager: EntityManager): Repository<IncidentAction> {
    return manager.getRepository(IncidentAction);
  }

  private adminLogs(manager: EntityManager): Repository<AdminActionLog> {
    return manager.getRepository(AdminActionLog);
  }

  async recordIncident(
    manager: EntityManager,
    input: IncidentInput,
  ): Promise<OperationsIncident> {
    if (!input.domain || !input.impact || !input.owner) {
      throw new BadRequestException('INCIDENT_CONTEXT_INCOMPLETE');
    }
    const now = input.now ?? new Date();
    const incident = await this.incidents(manager).save({
      domain: input.domain,
      severity: input.severity,
      impact: input.impact,
      owner: input.owner,
      status: 'open',
      correlation_type: input.correlationType ?? null,
      correlation_id: input.correlationId ?? null,
      root_cause: null,
      fix_verification: {},
      resolved_at: null,
      started_at: now,
    } as unknown as OperationsIncident);
    if (input.severity === 'critical') {
      await this.actions(manager).save({
        incident_id: incident.incident_id,
        actor_user_id: '00000000-0000-0000-0000-000000000000',
        action: 'automatic_alert_raised',
        note: 'critical incident alert (internal, no external provider)',
      } as unknown as IncidentAction);
    }
    return incident;
  }

  async addAction(
    manager: EntityManager,
    input: {
      incidentId: string;
      actorUserId: string;
      action: string;
      note: string;
    },
  ): Promise<IncidentAction> {
    const incident = await this.incidents(manager).findOne({
      where: { incident_id: input.incidentId },
    });
    if (!incident) throw new BadRequestException('INCIDENT_NOT_FOUND');
    return this.actions(manager).save({
      incident_id: input.incidentId,
      actor_user_id: input.actorUserId,
      action: input.action,
      note: input.note,
    } as unknown as IncidentAction);
  }

  /** §11: resolution requires root cause + a fix-verification test record. */
  async resolveIncident(
    manager: EntityManager,
    input: {
      incidentId: string;
      actorUserId: string;
      rootCause: string;
      fixVerification: {
        verified: boolean;
        evidence: string;
        testName: string;
      };
      now?: Date;
    },
  ): Promise<OperationsIncident> {
    const incident = await this.incidents(manager).findOne({
      where: { incident_id: input.incidentId },
    });
    if (!incident) throw new BadRequestException('INCIDENT_NOT_FOUND');
    if (incident.status === 'resolved') return incident;
    if (input.rootCause.trim().length < 3 || !input.fixVerification.verified) {
      throw new ConflictException('ROOT_CAUSE_AND_FIX_VERIFICATION_REQUIRED');
    }
    incident.status = 'resolved';
    incident.root_cause = input.rootCause;
    incident.fix_verification = safeCommerceMetadata({
      ...input.fixVerification,
    });
    incident.resolved_at = input.now ?? new Date();
    await this.incidents(manager).save(incident);
    await this.addAction(manager, {
      incidentId: input.incidentId,
      actorUserId: input.actorUserId,
      action: 'incident_resolved',
      note: 'root cause + fix verification recorded',
    });
    return incident;
  }

  async search(
    manager: EntityManager,
    filters: { domain?: string; status?: string },
  ): Promise<OperationsIncident[]> {
    return this.incidents(manager).find({ where: filters });
  }

  async summary(
    manager: EntityManager,
    now = new Date(),
  ): Promise<Record<string, unknown>> {
    const all = await this.incidents(manager).find();
    const resolved = all.filter((row) => row.resolved_at !== null);
    const durations = resolved.map(
      (row) => (row.resolved_at as Date).getTime() - row.started_at.getTime(),
    );
    const groups = new Map<string, number>();
    for (const row of all) {
      const key = `${row.domain}:${row.impact}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    return {
      total_incidents: all.length,
      open_incidents: all.filter((row) => row.status === 'open').length,
      critical_incidents: all.filter((row) => row.severity === 'critical')
        .length,
      mean_time_to_resolve_ms: durations.length
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : null,
      recurring_error_groups: [...groups.entries()]
        .filter(([, count]) => count > 1)
        .map(([key, count]) => ({ key, count })),
      queue_status: 'NOT_TESTED_NO_QUEUE_INTROSPECTION',
      backup_health: 'NOT_TESTED_NO_BACKUP_SYSTEM',
      restore_test: 'NOT_PERFORMED_LOCAL_ONLY',
      generated_at: now.toISOString(),
    };
  }

  /** §11: every admin change/action is recorded, without PHI or secrets. */
  async recordAdminAction(
    manager: EntityManager,
    input: {
      actorUserId: string;
      action: string;
      reason: string;
      targetType?: string | null;
      targetId?: string | null;
    },
  ): Promise<AdminActionLog> {
    if (!input.actorUserId || input.reason.trim().length < 3) {
      throw new BadRequestException('ADMIN_ACTION_REQUIRES_ACTOR_AND_REASON');
    }
    return this.adminLogs(manager).save({
      actor_user_id: input.actorUserId,
      action: input.action,
      reason: input.reason,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
    } as unknown as AdminActionLog);
  }
}
