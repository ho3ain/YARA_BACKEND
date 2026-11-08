import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { RlsContextService } from '../../security/services/rls-context.service';
import { SlaPolicy } from '../entities/service-catalog.entity';
import { ServiceCase } from '../entities/service-case.entity';
import { CaseOutboxService } from './outbox.service';
import { OperationalMetricsService } from './operational-metrics.service';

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

  /**
   * Launch-readiness: the legacy SLA scheduler is DISABLED. The consolidated
   * lifecycle scheduler (ConsultationLifecycleScheduler) is the single source
   * of truth for acceptance/response/chat/access/appeal timing. Keeping an
   * active second cron would emit patient-silence "breaches" and duplicate
   * warnings, contradicting owner rules §18 and §10-17.
   *
   * The pure deadline helpers above remain exported for historical arithmetic
   * tests; no runtime path writes `sla_breached_at` or a legacy outbox event.
   */
  async sweep(): Promise<number> {
    await Promise.resolve();
    void this.dataSource;
    void this.rls;
    void this.outbox;
    void this.metrics;
    void this.logger;
    return 0;
  }

  /** Deprecated no-op: lifecycle sweep owns all SLA state transitions. */
  async checkBreaches(_now: Date = new Date()): Promise<number> {
    await Promise.resolve();
    void _now;
    return 0;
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
