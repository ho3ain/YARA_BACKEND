import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import type { ReminderEventPayloadV1 } from '../contracts/reminder-event.contract';

@Injectable()
export class MedicationReminderListener {
  private readonly logger = new Logger(MedicationReminderListener.name);

  constructor(
    private readonly notificationCreator: NotificationCreatorService,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
  ) {}

  @OnEvent('reminder.trigger.medication')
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
      custom_subject: 'یادآور سلامت',
      custom_body: 'زمان انجام یکی از یادآورهای شما فرا رسیده است.',
      channels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
      medication_plan_id: payload.entityId,
      metadata: {
        entity_type: 'medication',
        reminder_id: payload.reminderId,
        occurrence_id: payload.occurrence.occurrence_id,
        deep_link: `salamat://today/reminder/${payload.occurrence.occurrence_id}`,
        event_version: payload.version,
      },
      idempotency_key: `reminder-medication-${payload.occurrence.occurrence_id}`,
    });
  }
}

