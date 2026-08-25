import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {ApiTags, ApiBearerAuth} from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CreateReminderDto } from '../dto/create-reminder.dto';
import {
  ReminderHistoryQueryDto,
  ReminderTodayQueryDto,
} from '../dto/reminder-query.dto';
import { ReminderActionDto } from '../dto/trigger-reminder.dto';
import { UpdateReminderDto } from '../dto/update-reminder.dto';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderCoreService } from '../services/reminderCore.service';
import { ReminderOccurrenceService } from '../services/reminderOccurrence.service';

@ApiTags('reminder-core')
@Controller('reminders')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
export class ReminderController {
  constructor(
    private readonly reminders: ReminderCoreService,
    private readonly occurrences: ReminderOccurrenceService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  create(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateReminderDto) {
    return this.reminders.createForActor(actor, dto);
  }

  @ApiBearerAuth('bearer')
  @Get('today')
  today(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ReminderTodayQueryDto,
  ) {
    return this.occurrences.getTodayForActor(
      actor,
      query.patient_id,
      query.date,
    );
  }

  @Get('history')
  history(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ReminderHistoryQueryDto,
  ) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    return this.occurrences.getHistoryForActor(
      actor,
      query.patient_id,
      from,
      to,
    );
  }

  @Get(':id')
  get(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reminders.getForActor(actor, id);
  }

  @Patch(':id')
  update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReminderDto,
  ) {
    return this.reminders.updateForActor(actor, id, dto);
  }

  @Post(':id/pause')
  pause(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reminders.pauseForActor(actor, id);
  }

  @Post(':id/resume')
  resume(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reminders.resumeForActor(actor, id);
  }

  @Post(':id/cancel')
  cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reminders.cancelForActor(actor, id);
  }

  @Post('occurrences/:id/complete')
  complete(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReminderActionDto,
  ) {
    return this.occurrences.applyAction(
      actor,
      id,
      ReminderOccurrenceStatus.COMPLETED,
      dto.reason,
    );
  }

  @Post('occurrences/:id/skip')
  skip(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReminderActionDto,
  ) {
    return this.occurrences.applyAction(
      actor,
      id,
      ReminderOccurrenceStatus.SKIPPED,
      dto.reason,
    );
  }

  @Post('occurrences/:id/miss')
  miss(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReminderActionDto,
  ) {
    return this.occurrences.applyAction(
      actor,
      id,
      ReminderOccurrenceStatus.MISSED,
      dto.reason,
    );
  }
}
