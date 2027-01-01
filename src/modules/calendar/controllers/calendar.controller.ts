import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CalendarMonthQueryDto } from '../dto/calendar-month-query.dto';
import { CalendarMonthResponseDto } from '../dto/calendar-month-response.dto';
import { CalendarMonthService } from '../services/calendarMonth.service';

/**
 * `GET /calendar/month` — contract `API-002` §3.1 (TASK-BE-003).
 * Additive read endpoint for FEAT-002 T-12 (header calendar sheet).
 * Guards and roles follow the reminder-core pattern
 * (`reminder.controller.ts` : 45–48).
 */
@ApiTags('calendar')
@Controller('calendar')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
@ApiBearerAuth('bearer')
export class CalendarController {
  constructor(private readonly calendar: CalendarMonthService) {}

  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Calendar data for one month in the patient timezone',
    description:
      'Returns, for the requested month (patient-local): refill runout days ' +
      '(stored medication_inventory.depletion_estimated_at, with a per-day ' +
      'refill_in_progress map), the streak (identical rule as ' +
      'GET /reminders/streak), appointment days (actor-visible bookings with ' +
      'a slot start in the month, computed here — GET /booking/mine is not ' +
      'changed) and the monthly report (per-day totals identical to ' +
      'GET /reminders/performance plus month totals). Contract API-002.',
  })
  @ApiOkResponse({ type: CalendarMonthResponseDto })
  @Get('month')
  month(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: CalendarMonthQueryDto,
  ) {
    return this.calendar.getMonthForActor(actor, query.month, query.patient_id);
  }
}
