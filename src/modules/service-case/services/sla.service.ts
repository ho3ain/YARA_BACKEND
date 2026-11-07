import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { RlsContextService } from '../../security/services/rls-context.service';
import { SlaPolicy } from '../entities/service-catalog.entity';
import { ServiceCase } from '../entities/service-case.entity';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';
import { safeMetadata } from './helpers';

function addMinutes(now: Date, minutes: number): Date {
  return new Date(now.getTime() + minutes * 60_000);
}

export interface SlaDeadlines {
  acceptance_due_at: Date | null;
  first_response_due_at: Date | null;
  final_answer_due_at: Date | null;
  patient_reply_due_at: Date | null;
  sla_warning_at: Date | null;
}

/** Pure, testable SLA arithmetic. All minutes come from an approved policy. */
export function deadlinesOnSubmit(policy: SlaPolicy, now: Date): SlaDeadlines {
  const acceptanceDue = addMinutes(now, policy.acceptance_due_minutes);
  return {
    acceptance_due_at: acceptanceDue,
    first_response_due_at: null,
    final_answer_due_at: null,
    patient_reply_due_at: null,
    sla_warning_at: addMinutes(
      acceptanceDue,
      -Math.min(policy.warning_minutes, policy.acceptance_due_minutes),
    ),
  };
}

export function deadlinesOnAccept(policy: SlaPolicy, now: Date): SlaDeadlines {
  const firstResponseDue = addMinutes(now, policy.first_response_due_minutes);
  const finalAnswerDue = addMinutes(now, policy.final_answer_due_minutes);
  return {
    acceptance_due_at: null,
    first_response_due_at: firstResponseDue,
    final_answer_due_at: finalAnswerDue,
    patient_reply_due_at: null,
    sla_warning_at: addMinutes(
      firstResponseDue,
      -Math.min(policy.warning_minutes, policy.first_response_due_minutes),
    ),
  };
}

export function deadlinesOnFollowUp(
  policy: SlaPolicy,
  currentFinalAnswerDue: Date | null,
  now: Date,
): SlaDeadlines {
  const patientReplyDue = addMinutes(now, policy.patient_reply_due_minutes);
  return {
    acceptance_due_at: null,
    first_response_due_at: null,
    // The pharmacist clock is PAUSED while waiting for the patient.
    final_answer_due_at: currentFinalAnswerDue,
    patient_reply_due_at: patientReplyDue,
    sla_warning_at: addMinutes(
      patientReplyDue,
      -Math.min(policy.warning_minutes, policy.patient_reply_due_minutes),
    ),
  };
}

/** Resumes the pharmacist clock by the exact time the patient waited. */
export function resumeFinalAnswerDeadline(
  finalAnswerDue: Date | null,
  patientReplyRequestedAt: Date,
  repliedAt: Date,
): Date | null {
  if (!finalAnswerDue) return null;
  const waitedMs = Math.max(
    0,
    repliedAt.getTime() - patientReplyRequestedAt.getTime(),
  );
  return new Date(finalAnswerDue.getTime() + waitedMs);
}

@Injectable()
export class CaseSlaService {
  private readonly logger = new Logger(CaseSlaService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly outbox: CaseOutboxService,
    private readonly metrics: OperationalMetricsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    return this.checkBreaches();
  }

  /**
   * Emits warning/breach events for open cases. Only identifiers/state codes
   * are written; no consultation content is read or logged.
   */
  async checkBreaches(now = new Date()): Promise<number> {
    return this.rls.withService('pharmacist-ops', async (manager) => {
      const cases = manager.getRepository(ServiceCase);
      const open = await cases
        .createQueryBuilder('c')
        .select([
          'c.case_id',
          'c.owner_user_id',
          'c.assigned_provider_user_id',
          'c.acceptance_due_at',
          'c.first_response_due_at',
          'c.final_answer_due_at',
          'c.patient_reply_due_at',
          'c.sla_warning_at',
          'c.sla_breached_at',
          'c.status',
          'c.version',
        ])
        .where('c.status IN (:...statuses)', {
          statuses: [
            'awaiting_assignment',
            'accepted',
            'awaiting_patient',
            'in_consultation',
          ],
        })
        .getMany();
      let events = 0;
      for (const serviceCase of open) {
        const due = this.effectiveDue(serviceCase);
        if (!due || serviceCase.sla_breached_at) continue;
        if (now >= due) {
          await cases.update(
            { case_id: serviceCase.case_id },
            { sla_breached_at: now, version: serviceCase.version + 1 },
          );
          await this.metrics.increment(manager, 'sla.breached');
          await this.outbox.enqueue(manager, {
            eventType: 'sla.breached',
            caseId: serviceCase.case_id,
            recipientUserId:
              serviceCase.assigned_provider_user_id ??
              serviceCase.owner_user_id,
            dedupeKey: `${serviceCase.case_id}:sla.breached:${serviceCase.version}`,
            payload: safeMetadata({
              case_id: serviceCase.case_id,
              status: serviceCase.status,
            }),
          });
          events += 1;
        } else if (
          serviceCase.sla_warning_at &&
          now >= serviceCase.sla_warning_at
        ) {
          await this.metrics.increment(manager, 'sla.warning');
          await this.outbox.enqueue(manager, {
            eventType: 'sla.warning',
            caseId: serviceCase.case_id,
            recipientUserId:
              serviceCase.assigned_provider_user_id ??
              serviceCase.owner_user_id,
            dedupeKey: `${serviceCase.case_id}:sla.warning:${serviceCase.version}`,
            payload: safeMetadata({
              case_id: serviceCase.case_id,
              status: serviceCase.status,
            }),
          });
          events += 1;
        }
      }
      if (events) {
        this.logger.warn(`pharmacist SLA sweep emitted ${events} event(s)`);
      }
      return events;
    });
  }

  private effectiveDue(serviceCase: ServiceCase): Date | null {
    switch (serviceCase.status) {
      case 'awaiting_assignment':
        return serviceCase.acceptance_due_at;
      case 'accepted':
        return serviceCase.first_response_due_at;
      case 'awaiting_patient':
        return serviceCase.patient_reply_due_at;
      case 'in_consultation':
        return serviceCase.final_answer_due_at;
      default:
        return null;
    }
  }
}
