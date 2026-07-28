import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

@Injectable()
export class MedicationRefillListener {
  private readonly logger = new Logger(MedicationRefillListener.name);

  @OnEvent('reminder.trigger.medication_refill')
  async handleRefillReminder(payload: unknown) {
    this.logger.log(
      `Medication refill reminder triggered: ${JSON.stringify(payload)}`,
    );

    // create notification
  }
}
