import { Injectable } from '@nestjs/common';
import { NotificationCreatorService } from './notificationCreator.service';
import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';

import { NotificationWorkflowType } from '../enums/notification-workflow.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';

@Injectable()
export class NotificationOrchestratorService {
  constructor(private creator: NotificationCreatorService) {}

  async executeWorkflow(workflow: NotificationWorkflowType, payload: any) {
    switch (workflow) {
      case NotificationWorkflowType.SIMPLE_REMINDER:
        return this.handleSimpleReminder(payload);

      case NotificationWorkflowType.MEDICATION_ADHERENCE:
        return this.handleMedicationAdherence(payload);

      case NotificationWorkflowType.ESCALATION_FLOW:
        return this.handleEscalation(payload);

      default:
        throw new Error('Unsupported workflow');
    }
  }

  private async handleSimpleReminder(payload: any) {
    return this.creator.create({
      ...payload,
      priority: NotificationPriority.MEDIUM,
      type: NotificationType.REMINDER,
    });
  }

  /**
   * Multi‑step reminder
   */
  private async handleMedicationAdherence(payload: any) {
    await this.creator.create({
      ...payload,
      channels: [NotificationChannel.PUSH],
      priority: NotificationPriority.HIGH,
      type: NotificationType.REMINDER,
    });

    await this.creator.create({
      ...payload,
      channels: [NotificationChannel.SMS],
      priority: NotificationPriority.HIGH,
      type: NotificationType.REMINDER,
    });
  }

  /**
   * Escalation flow
   */
  private async handleEscalation(payload: any) {
    const { caregiver_id } = payload;

    if (!caregiver_id) return;

    await this.creator.create({
      user_id: caregiver_id,
      custom_subject: 'Medication Missed',
      custom_body: 'Patient missed medication dose.',
      channels: [NotificationChannel.PUSH, NotificationChannel.SMS],
      priority: NotificationPriority.URGENT,
      type: NotificationType.ESCALATION,
    });
  }
}
