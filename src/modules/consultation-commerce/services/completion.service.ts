import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { ServiceCase } from '../../service-case/entities/service-case.entity';
import type {
  CaseCompletionHook,
  CaseCompletionHookInput,
} from '../../service-case/hooks/case-completion-hook';
import { ConsultationOrder } from '../entities/commerce.entity';
import { MedicalFileAccessService } from './medical-file.service';
import { OperationsService } from './operations.service';
import { SettlementService } from './settlement.service';

/**
 * §6 + §8 + §14: runs INSIDE the case-completion transaction. A completed
 * case with a final answer creates exactly one provider earning, revokes all
 * medical-file grants, and never blocks the case workflow on legacy data.
 */
@Injectable()
export class ConsultationCompletionService implements CaseCompletionHook {
  constructor(
    private readonly settlement: SettlementService,
    private readonly files: MedicalFileAccessService,
    private readonly operations: OperationsService,
  ) {}

  async onCaseCompleted(input: CaseCompletionHookInput): Promise<void> {
    const manager: EntityManager = input.manager;
    const serviceCase = await manager
      .getRepository(ServiceCase)
      .findOne({ where: { case_id: input.caseId } });
    if (!serviceCase || serviceCase.status !== 'completed') return;
    if (!input.finalAnswerPresent) {
      await this.operations.recordIncident(manager, {
        domain: 'consultation',
        severity: 'high',
        impact: 'completion_without_final_answer_no_earning',
        owner: 'consultation-commerce',
        correlationType: 'case',
        correlationId: input.caseId,
        now: input.now,
      });
      return;
    }
    await this.files.revokeCaseGrants(manager, input.caseId, input.now);
    const order = await manager
      .getRepository(ConsultationOrder)
      .findOne({ where: { case_id: input.caseId } });
    if (!order) {
      // Legacy case created before commerce: completing it must still work.
      await this.operations.recordIncident(manager, {
        domain: 'consultation',
        severity: 'medium',
        impact: 'completed_case_without_commerce_order_no_earning',
        owner: 'consultation-commerce',
        correlationType: 'case',
        correlationId: input.caseId,
        now: input.now,
      });
      return;
    }
    const providerUserId =
      input.providerUserId ?? serviceCase.assigned_provider_user_id;
    if (!providerUserId) {
      await this.operations.recordIncident(manager, {
        domain: 'consultation',
        severity: 'high',
        impact: 'completed_case_without_provider_no_earning',
        owner: 'consultation-commerce',
        correlationType: 'case',
        correlationId: input.caseId,
        now: input.now,
      });
      return;
    }
    await this.settlement.creditEarning(manager, {
      caseId: input.caseId,
      providerUserId,
      finalAnswerPresent: true,
      caseStatus: 'completed',
      orderPriceSnapshot: order.price_snapshot,
      now: input.now,
    });
  }
}
