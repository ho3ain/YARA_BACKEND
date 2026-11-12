import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaseAccessPolicyService } from '../../service-case/services/access-policy.service';
import { CaseConversationService } from '../../service-case/services/conversation.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { AssignmentOffer } from '../entities/pharmacist.entity';
import { PharmacistAssignmentService } from './assignment.service';

/** Pharmacist workspace. Every read is scoped to an active assignment/offer. */
@Injectable()
export class PharmacistCaseService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly access: CaseAccessPolicyService,
    private readonly encryption: EncryptionService,
    private readonly conversations: CaseConversationService,
    private readonly assignment: PharmacistAssignmentService,
  ) {}

  private read<T>(
    work: (manager: import('typeorm').EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.rls.withService('pharmacist-ops', work);
  }

  async queue(actor: AuthenticatedUser, page: number, limit: number) {
    return this.read(async (manager) => {
      const offers = (
        await manager.getRepository(AssignmentOffer).find({
          where: { provider_user_id: actor.user_id, status: 'offered' },
        })
      )
        .filter((offer) => offer.expires_at > new Date())
        .sort(
          (a, b) =>
            (a.created_at?.getTime() ?? 0) - (b.created_at?.getTime() ?? 0),
        );
      const caseIds = offers
        .slice((page - 1) * limit, page * limit)
        .map((o) => o.case_id);
      const cases = await manager.getRepository(ServiceCase).find();
      return {
        items: caseIds
          .map((id) => cases.find((row) => row.case_id === id))
          .filter((row): row is ServiceCase => Boolean(row))
          .map((row) => ({
            case_id: row.case_id,
            case_number: row.case_number,
            status: row.status,
            priority: row.priority,
            acceptance_due_at: row.acceptance_due_at?.toISOString() ?? null,
            created_at: row.created_at?.toISOString() ?? null,
          })),
        total: offers.length,
      };
    });
  }

  async assigned(actor: AuthenticatedUser, page: number, limit: number) {
    return this.read(async (manager) => {
      const rows = (
        await manager.getRepository(ServiceCase).find({
          where: { assigned_provider_user_id: actor.user_id },
        })
      ).sort(
        (a, b) =>
          (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0),
      );
      return {
        items: rows.slice((page - 1) * limit, page * limit).map((row) => ({
          case_id: row.case_id,
          case_number: row.case_number,
          status: row.status,
          priority: row.priority,
          first_response_due_at:
            row.first_response_due_at?.toISOString() ?? null,
          final_answer_due_at: row.final_answer_due_at?.toISOString() ?? null,
          created_at: row.created_at?.toISOString() ?? null,
        })),
        total: rows.length,
      };
    });
  }

  async detail(caseId: string, actor: AuthenticatedUser) {
    return this.read(async (manager) => {
      const serviceCase = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!serviceCase) throw new NotFoundException('CASE_NOT_FOUND');
      const decision = this.access.decide(actor, serviceCase, 'provider_read');
      if (!decision.allowed) throw new ForbiddenException(decision.reason);
      await this.access.requireClinicalAccess(
        manager,
        actor,
        serviceCase,
        'question',
      );
      return {
        case_id: serviceCase.case_id,
        case_number: serviceCase.case_number,
        status: serviceCase.status,
        priority: serviceCase.priority,
        catalog_snapshot: serviceCase.catalog_snapshot,
        question: serviceCase.question_encrypted
          ? this.encryption.decrypt(serviceCase.question_encrypted)
          : null,
        conversation_id: serviceCase.conversation_id,
        acceptance_due_at: serviceCase.acceptance_due_at?.toISOString() ?? null,
        first_response_due_at:
          serviceCase.first_response_due_at?.toISOString() ?? null,
        final_answer_due_at:
          serviceCase.final_answer_due_at?.toISOString() ?? null,
        patient_reply_due_at:
          serviceCase.patient_reply_due_at?.toISOString() ?? null,
        sla_breached_at: serviceCase.sla_breached_at?.toISOString() ?? null,
      };
    });
  }

  listMessages(
    caseId: string,
    actor: AuthenticatedUser,
    page: number,
    limit: number,
  ) {
    return this.conversations.listMessages(caseId, actor, page, limit);
  }

  sendMessage(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
    key?: string,
  ) {
    return this.conversations.sendText(caseId, actor, content, key);
  }

  followUp(caseId: string, actor: AuthenticatedUser, content: string) {
    return this.conversations.requestAdditionalInformation(
      caseId,
      actor,
      content,
    );
  }

  finalAnswer(
    caseId: string,
    actor: AuthenticatedUser,
    content: string,
    key?: string,
  ) {
    return this.conversations.submitFinalAnswer(caseId, actor, content, key);
  }

  refer(
    caseId: string,
    actor: AuthenticatedUser,
    targetDomain: string,
    reason: string,
  ) {
    return this.conversations.refer(caseId, actor, targetDomain, reason);
  }

  accept(caseId: string, actor: AuthenticatedUser, offerId?: string) {
    return this.assignment.accept(caseId, actor, offerId);
  }

  reject(
    caseId: string,
    actor: AuthenticatedUser,
    reason: string,
    offerId?: string,
  ) {
    return this.assignment.reject(caseId, actor, reason, offerId);
  }
}
