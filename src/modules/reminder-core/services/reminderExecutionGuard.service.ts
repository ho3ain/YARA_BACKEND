import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ReminderExecution } from '../../../entities/reminder/reminder-execution.entity';

@Injectable()
export class ReminderExecutionGuardService {
  constructor(
    @InjectRepository(ReminderExecution)
    private executionRepo: Repository<ReminderExecution>,
  ) {}

  async canExecute(reminderId: string): Promise<boolean> {
    const lastExecution = await this.executionRepo.findOne({
      where: { reminder_id: reminderId },
      order: { triggered_at: 'DESC' },
    });

    if (!lastExecution) return true;

    const diffMs = Date.now() - new Date(lastExecution.triggered_at).getTime();

    // جلوگیری از اجرای مجدد در کمتر از 30 ثانیه
    if (diffMs < 30000) {
      return false;
    }

    return true;
  }
}
