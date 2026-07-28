import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

@Injectable()
export class SymptomReminderListener {
  @OnEvent('reminder.completed')
  async handleReminderCompleted(payload: any) {
    if (payload.entity_type !== 'symptom') {
      return;
    }

    // future logic
    // create pre-log
    // notify analytics
  }
}
