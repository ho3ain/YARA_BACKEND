import {
  Controller,
  Get,
  Post,
  Param,
  Delete,
  ParseUUIDPipe,
  NotFoundException,
  Logger,
  Put,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Reminder } from '../../../entities/reminder/reminder.entity';
import { ReminderCoreService } from '../services/reminderCore.service';
import { ReminderSchedulerService } from '../services/reminderScheduler.service';

@Controller('admin/reminders')
export class AdminControlController {
  private readonly logger = new Logger(AdminControlController.name);

  constructor(
    @InjectRepository(Reminder)
    private reminderRepo: Repository<Reminder>,
    private reminderCoreService: ReminderCoreService,
    private reminderSchedulerService: ReminderSchedulerService,
  ) {}

  @Get()
  async findAll(): Promise<Reminder[]> {
    this.logger.log('Fetching all reminders');
    return this.reminderRepo.find();
  }

  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<Reminder> {
    this.logger.log(`Fetching reminder with ID: ${id}`);
    const reminder = await this.reminderRepo.findOneBy({ reminder_id: id });
    if (!reminder) {
      throw new NotFoundException(`Reminder with ID ${id} not found.`);
    }
    return reminder;
  }

  @Post(':id/trigger')
  async triggerReminderManually(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    this.logger.log(`Manually triggering reminder ID: ${id}`);
    const reminder = await this.reminderRepo.findOneBy({ reminder_id: id });
    if (!reminder) {
      throw new NotFoundException(`Reminder with ID ${id} not found.`);
    }

    // Directly call triggerReminder - guard might be bypassed intentionally
    await this.reminderCoreService.triggerReminder(reminder);
    this.logger.log(`Successfully triggered reminder ID: ${id}`);
  }

  @Put(':id/cancel')
  async cancelReminderManually(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Reminder> {
    this.logger.log(`Manually cancelling reminder ID: ${id}`);
    const reminder = await this.reminderRepo.findOneBy({ reminder_id: id });
    if (!reminder) {
      throw new NotFoundException(`Reminder with ID ${id} not found.`);
    }

    reminder.is_active = false;
    reminder.status = 'cancelled';
    const updatedReminder = await this.reminderRepo.save(reminder);
    this.logger.log(`Successfully cancelled reminder ID: ${id}`);
    return updatedReminder;
  }

  @Delete(':id')
  async deleteReminder(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    this.logger.log(`Deleting reminder ID: ${id}`);
    const result = await this.reminderRepo.delete(id);
    if (result.affected === 0) {
      throw new NotFoundException(`Reminder with ID ${id} not found.`);
    }
    this.logger.log(`Successfully deleted reminder ID: ${id}`);
  }

  // Example: Force re-run scheduler (use with caution)
  @Post('scheduler/run-now')
  async runSchedulerNow(): Promise<void> {
    this.logger.warn('Forcing immediate scheduler run.');
    // This directly calls the cron job method. Be careful in production.
    await this.reminderSchedulerService.processDueReminders();
    this.logger.log('Scheduler run initiated.');
  }
}
