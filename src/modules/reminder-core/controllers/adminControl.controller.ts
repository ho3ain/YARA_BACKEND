import {
  Controller,
  Delete,
  Get,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { AuditService } from '../../audit/services/audit.service';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ReminderCoreService } from '../services/reminderCore.service';
import { ReminderSchedulerService } from '../services/reminderScheduler.service';

@ApiTags('reminder-core-admin')
@Controller('admin/reminders')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@ApiBearerAuth('bearer')
export class AdminControlController {
  private readonly logger = new Logger(AdminControlController.name);

  constructor(
    @InjectRepository(Reminder)
    private readonly reminderRepo: Repository<Reminder>,
    private readonly reminderCore: ReminderCoreService,
    private readonly scheduler: ReminderSchedulerService,
    private readonly audit: AuditService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get()
  findAll() {
    return this.reminderRepo.find();
  }

  @ApiBearerAuth('bearer')
  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.getReminder(id);
  }

  @Post(':id/trigger')
  async trigger(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const reminder = await this.getReminder(id);
    await this.reminderCore.triggerReminder(reminder);
    await this.logAction(actor, reminder, 'ADMIN_TRIGGER');
    return { triggered: true };
  }

  @Put(':id/cancel')
  async cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const reminder = await this.getReminder(id);
    const result = await this.reminderCore.cancelReminder(reminder);
    await this.logAction(actor, reminder, 'ADMIN_CANCEL');
    return result;
  }

  /** Backward-compatible route; deletion is intentionally non-destructive. */
  @Delete(':id')
  async deleteAsCancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const reminder = await this.getReminder(id);
    const result = await this.reminderCore.cancelReminder(reminder);
    await this.logAction(actor, reminder, 'ADMIN_DELETE_AS_CANCEL');
    return result;
  }

  @Post('scheduler/run-now')
  async runSchedulerNow(@AuthUser() actor: AuthenticatedUser) {
    const result = await this.scheduler.processDueReminders();
    await this.audit.log({
      entityType: 'reminder_scheduler',
      entityId: actor.user_id,
      action: 'ADMIN_RUN_SCHEDULER',
      userId: actor.user_id,
      payload: result,
    });
    return result;
  }

  private async getReminder(id: string) {
    const reminder = await this.reminderRepo.findOne({
      where: { reminder_id: id },
    });
    if (!reminder) throw new NotFoundException(`Reminder ${id} not found`);
    return reminder;
  }

  private async logAction(
    actor: AuthenticatedUser,
    reminder: Reminder,
    action: string,
  ) {
    await this.audit.log({
      entityType: 'reminder',
      entityId: reminder.reminder_id,
      action,
      userId: actor.user_id,
      payload: { patient_id: reminder.patient_id },
    });
    this.logger.log(`${action} reminder=${reminder.reminder_id}`);
  }
}
