import { Injectable, Logger } from '@nestjs/common';
import { NotificationCreatorService } from 'src/modules/notification/services/notificationCreator.service';
import { NotificationChannel } from 'src/modules/notification/enums/notification-channel.enum';

@Injectable()
export class ReminderEscalationService {
  private readonly logger = new Logger(ReminderEscalationService.name);

  constructor(
    private readonly notificationCreator: NotificationCreatorService,
  ) {}

  async escalate(
    userId: string,
    medicationPlanId: string,
    minutesLate: number,
  ) {
    this.logger.warn(
      `Escalation triggered for user ${userId}, late: ${minutesLate} minutes`,
    );

    if (minutesLate >= 60) {
      await this.notificationCreator.create({
        user_id: userId,
        custom_subject: 'Urgent Medication Alert',
        custom_body: 'You missed your medication dose.',
        channels: [NotificationChannel.SMS],
        medication_plan_id: medicationPlanId,
      });
    }
  }
}
