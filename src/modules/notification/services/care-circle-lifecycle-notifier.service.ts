import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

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
  | 'connection.access_extended'
  | 'connection.revoked'
  | 'care_task.created'
  | 'care_task.assigned'
  | 'care_task.completed'
  | 'care_task.cancelled'
  | 'care_task.confirmed'
  | 'care_handover.created'
  | 'care_handover.acknowledged'
  | 'care_handover.declined';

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

  constructor(
    private readonly creator: NotificationCreatorService,
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {}

  /**
   * Per-relationship mute (spec page 8): a user may silence one
   * relationship's lifecycle events without touching global preferences.
   * Resolved here — the single choke point — so no call site can forget it.
   * Mute lookup failures never block a notification silently; they log.
   */
  private async isMuted(input: {
    userId: string;
    connectionId?: string;
    patientId?: string;
    counterpartUserId?: string;
  }): Promise<boolean> {
    if (!this.dataSource) return false;
    try {
      let connectionId = input.connectionId;
      if (!connectionId && input.patientId && input.counterpartUserId) {
        const rows = await this.dataSource.query<Array<{ id: string }>>(
          `SELECT id FROM public.connections
           WHERE target_person_id = $1
             AND acceptor_account_id IN ($2, $3)
           LIMIT 1`,
          [input.patientId, input.userId, input.counterpartUserId],
        );
        connectionId = rows[0]?.id;
      }
      if (!connectionId) return false;
      const mutes = await this.dataSource.query<Array<{ muted: boolean }>>(
        `SELECT muted FROM public.care_circle_notification_mutes
         WHERE user_id = $1 AND connection_id = $2`,
        [input.userId, connectionId],
      );
      return mutes[0]?.muted === true;
    } catch (error) {
      this.logger.warn(
        `care-circle mute lookup failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return false;
    }
  }

  async notify(input: {
    userId: string;
    event: CareCircleLifecycleEvent;
    subject: string;
    body: string;
    entityId: string;
    /** Internal mute-resolution context only — never stored on the row. */
    connectionId?: string;
    patientId?: string;
    counterpartUserId?: string;
  }): Promise<void> {
    if (await this.isMuted(input)) return;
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
