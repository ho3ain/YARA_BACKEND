import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AuditService } from '../../audit/services/audit.service';

@Injectable()
export class CommunityAuditService {
  constructor(private readonly audit: AuditService) {}

  async logCommunityAction(
    manager: EntityManager,
    input: {
      action: string;
      communityId: string;
      performedBy: string;
      payload?: Record<string, unknown>;
      result?: string;
    },
  ): Promise<void> {
    await this.audit.log({
      entityType: 'COMMUNITY',
      entityId: input.communityId,
      action: input.action,
      userId: input.performedBy,
      payload: input.payload,
      result: input.result ?? 'SUCCESS',
      entityManager: manager,
    });
  }

  async logModerationAction(
    manager: EntityManager,
    input: {
      actionId: string;
      communityId: string;
      actionType: string;
      targetType: string;
      targetId: string;
      performedBy: string;
      reason: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.audit.log({
      entityType: 'COMMUNITY_MODERATION',
      entityId: input.actionId,
      action: input.actionType,
      userId: input.performedBy,
      payload: {
        community_id: input.communityId,
        target_type: input.targetType,
        target_id: input.targetId,
        reason: input.reason,
        ...input.payload,
      },
      result: 'SUCCESS',
      entityManager: manager,
    });
  }
}
