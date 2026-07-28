import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationCreatorService } from 'src/modules/notification/services/notificationCreator.service';
import { NotificationChannel } from 'src/modules/notification/enums/notification-channel.enum';
import { CreateNotificationDto } from 'src/modules/notification/dto/create-notification.dto';

@Injectable()
export class MedicationReminderListener {
  private readonly logger = new Logger(MedicationReminderListener.name);

  constructor(
    private readonly notificationCreator: NotificationCreatorService,
  ) {}

  @OnEvent('reminder.trigger.medication')
  async handleMedicationReminder(payload: {
    reminderId: string;
    entityId: string;
    userId: string;
  }) {
    this.logger.log(`Processing medication reminder ${payload.reminderId}`);

    const dto: CreateNotificationDto = {
      user_id: payload.userId,
      custom_subject: 'Medication Reminder',
      custom_body: 'Time to take your medication.',
      channels: [NotificationChannel.IN_APP, NotificationChannel.PUSH],
      medication_plan_id: payload.entityId,
    };

    await this.notificationCreator.create(dto);
  }
}
