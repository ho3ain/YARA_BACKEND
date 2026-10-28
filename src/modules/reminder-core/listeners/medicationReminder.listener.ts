import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';
import { renderMessage } from 'src/common/i18n/message-catalog';
import type { ReminderEventPayloadV1 } from '../contracts/reminder-event.contract';

/**
 * The scheduler emits `reminder.trigger.<entity_type>` for every triggered
 * occurrence (see ReminderEventService). Medication-plan reminders therefore
 * arrive on `reminder.trigger.medication_plan` — this listener must match
 * that exact channel or the dispatch chain silently drops the notification.
 */

@Injectable()
export class MedicationReminderListener {
  private readonly logger = new Logger(MedicationReminderListener.name);

  constructor(
    private readonly notificationCreator: NotificationCreatorService,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
  ) {}

  @OnEvent(`reminder.trigger.${ReminderEntityType.MEDICATION_PLAN}`)
  async handleMedicationReminder(payload: ReminderEventPayloadV1) {
    const patient = await this.patientRepo.findOne({
      where: { patient_id: payload.subject.patient_id },
      select: ['patient_id', 'user_id'],
    });
    if (!patient?.user_id) {
      this.logger.warn(
        `Medication reminder ${payload.reminderId} has no Patient account target`,
      );
      return;
    }

    await this.notificationCreator.create({
      user_id: patient.user_id,
      patient_id: patient.patient_id,
      custom_subject: renderMessage(null, 'notification.reminder.push.subject'),
      custom_body: renderMessage(null, 'notification.reminder.push.body'),
      channels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
      // HIGH (not URGENT): the user's critical opt-in raises presentation
      // priority, but it must not pretend to bypass channel or OS policies.
      priority:
        payload.reminder.critical_reminder_enabled === true
          ? NotificationPriority.HIGH
          : NotificationPriority.MEDIUM,
      type: NotificationType.REMINDER,
      medication_plan_id: payload.entityId,
      reminder_id: payload.reminderId,
      reminder_occurrence_id: payload.occurrence.occurrence_id,
      metadata: {
        entity_type: 'medication',
        reminder_id: payload.reminderId,
        occurrence_id: payload.occurrence.occurrence_id,
        critical_reminder_enabled:
          payload.reminder.critical_reminder_enabled === true,
        deep_link: `salamat://today/reminder/${payload.occurrence.occurrence_id}`,
        event_version: payload.version,
      },
      idempotency_key: `reminder-medication-${payload.occurrence.occurrence_id}`,
    });
  }
}
