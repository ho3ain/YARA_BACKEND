import { Injectable, Logger } from '@nestjs/common';

import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationCreatorService } from './notificationCreator.service';

export type CareCircleLifecycleEvent =
  | 'connection.accepted'
  | 'connection.rejected'
  | 'connection.permissions_updated'
  | 'connection.revoked'
  | 'care_task.created'
  | 'care_task.assigned'
  | 'care_task.completed'
  | 'care_task.cancelled'
  | 'care_task.confirmed';

/**
 * Spec §10.2 — lifecycle notifications for the Care Circle.
 *
 * Emitted through the canonical NotificationCreatorService (in-app channel
 * only: no provider is configured in this phase, and claiming a push was
 * sent would be untruthful). Subjects/bodies never contain health data —
 * only the fact that a relationship/task event happened.
 *
 * patient_id is deliberately NOT set: these are account-level lifecycle
 * events, not clinical notifications. NotificationAuthorizationService
 * rightly fails closed for patient-bound deliveries to non-self recipients
 * without a RECEIVE_* grant; binding a content-free lifecycle event to a
 * patient would silently drop most of them. Deep-linking uses the opaque
 * entity_id in metadata.
 *
 * Delivery is best-effort by design: a notification failure must never roll
 * back the lifecycle change itself, so every failure is logged and
 * swallowed. Idempotency keys make retries safe.
 */
@Injectable()
export class CareCircleLifecycleNotifier {
  private readonly logger = new Logger(CareCircleLifecycleNotifier.name);

  constructor(private readonly creator: NotificationCreatorService) {}

  async notify(input: {
    userId: string;
    event: CareCircleLifecycleEvent;
    subject: string;
    body: string;
    entityId: string;
  }): Promise<void> {
    try {
      await this.creator.create({
        user_id: input.userId,
        custom_subject: input.subject,
        custom_body: input.body,
        channels: [NotificationChannel.IN_APP],
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          category: 'care_circle',
          event: input.event,
          entity_id: input.entityId,
        },
        idempotency_key: `care-circle:${input.event}:${input.entityId}:${input.userId}`,
      });
    } catch (error) {
      this.logger.warn(
        `care-circle notification skipped (${input.event}): ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
