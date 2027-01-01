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
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiBearerAuth,
} from '@nestjs/swagger';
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

import { UpdateReminderOccurrenceDto } from '../dto/update-reminder-occurrence.dto';
import { ReminderPerformanceQueryDto } from '../dto/reminder-performance-query.dto';
import {
  ReminderOccurrenceResponseDto,
  ReminderPerformanceDayDto,
  ReminderResponseDto,
  ReminderStreakDto,
} from '../dto/reminder-response.dto';

@ApiTags('reminder-core')
@Controller('reminders')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
@ApiBearerAuth('bearer')
export class ReminderController {
  constructor(
    private readonly reminders: ReminderCoreService,
    private readonly occurrences: ReminderOccurrenceService,
  ) {}

  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Per-day reminder completion totals for one subject',
    description:
      'One row per patient-local day, sorted by date ascending. `pending` counts every ' +
      'status other than completed/skipped/missed.',
  })
  @ApiOkResponse({ type: [ReminderPerformanceDayDto] })
  @Get('performance')
  performance(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ReminderPerformanceQueryDto,
  ) {
    return this.occurrences.getPerformanceForActor(
      actor,
      query.patient_id,
      query.from,
      query.to,
    );
  }

  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Current and longest successful-day streak for one subject',
    description:
      'A successful day has total>0, completed>0, missed=0 and skipped=0. ' +
      'The current streak counts consecutive successful patient-local days ' +
      'ending yesterday; today is not yet counted.',
  })
  @ApiOkResponse({ type: ReminderStreakDto })
  @Get('streak')
  streak(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ReminderPerformanceQueryDto,
  ) {
    return this.occurrences.getStreakForActor(actor, query.patient_id);
  }

  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Override time, dose or note of a still-due occurrence' })
  @ApiOkResponse({ type: ReminderOccurrenceResponseDto })
  @Patch('occurrences/:id')
  updateOccurrence(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReminderOccurrenceDto,
  ) {
    return this.occurrences.updateOccurrenceForActor(actor, id, dto);
  }

  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Create a reminder for a resolved subject' })
  @ApiCreatedResponse({ type: ReminderResponseDto })
  @Post()
  create(@AuthUser() actor: AuthenticatedUser, @Body() dto: CreateReminderDto) {
    return this.reminders.createForActor(actor, dto);
  }

  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: "Today's reminder occurrences for one subject",
    description:
      'Returns occurrences whose effective time (`override_time ?? due_at`) ' +
      'falls on the requested patient-local day, generating the day’s ' +
      'occurrences first. Ordered by effective time ascending. Internal ' +
      'dispatch fields on each occurrence are non-contractual (API-001 §8 Q3).',
  })
  @ApiOkResponse({ type: [ReminderOccurrenceResponseDto] })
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

  @ApiOperation({
    summary: 'Reminder occurrences for a date range for one subject',
    description:
      'Generates occurrences for the range, then returns every status whose ' +
      'effective time (`override_time ?? due_at`) is in range, ordered by ' +
      'effective time ascending. Not past-only. Internal dispatch fields ' +
      'are non-contractual (API-001 §8 Q3).',
  })
  @ApiOkResponse({ type: [ReminderOccurrenceResponseDto] })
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

  @ApiOperation({ summary: 'Mark an occurrence completed' })
  @ApiCreatedResponse({ type: ReminderOccurrenceResponseDto })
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

  @ApiOperation({ summary: 'Mark an occurrence skipped' })
  @ApiCreatedResponse({ type: ReminderOccurrenceResponseDto })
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

  @ApiOperation({
    summary: 'Revert a completed, skipped or missed occurrence to due',
  })
  @ApiCreatedResponse({ type: ReminderOccurrenceResponseDto })
  @Post('occurrences/:id/undo')
  undo(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.occurrences.undoOccurrenceForActor(actor, id);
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
