import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Response contract for `GET /calendar/month` (contract `API-002` §4.1).
 *
 * Documentation-only Swagger classes (same approach as
 * `reminder-response.dto.ts`): they describe the payload the service
 * returns and are never used for validation or serialization.
 *
 * Field sources (YARA_BACKEND @ 0e7cfe4, see API-002 §2):
 * - streak fields mirror `ReminderStreakDto` (`reminder-response.dto.ts` : 290–296)
 * - per-day report rows mirror `ReminderPerformanceDayDto` (`reminder-response.dto.ts` : 262–287)
 * - runout fields come from `medication_inventory.depletion_estimated_at` /
 *   `refill_in_progress` (`medication-inventory.entity.ts` : 38–43, : 57–58)
 */

export class CalendarStreakDto {
  @ApiProperty({ type: Number })
  currentStreak!: number;

  @ApiProperty({ type: Number })
  longestStreak!: number;
}

export class CalendarReportDayDto {
  @ApiProperty({ format: 'date', example: '2027-01-15' })
  date!: string;

  @ApiProperty({ type: Number })
  total!: number;

  @ApiProperty({ type: Number })
  completed!: number;

  @ApiProperty({ type: Number })
  skipped!: number;

  @ApiProperty({ type: Number })
  missed!: number;

  @ApiProperty({ type: Number })
  pending!: number;

  @ApiProperty({
    type: Number,
    description:
      'completed / total * 100 for this day (0 when total is 0). Percentage points, not a 0–1 fraction.',
  })
  completionRate!: number;
}

export class CalendarReportTotalsDto {
  @ApiProperty({ type: Number })
  total!: number;

  @ApiProperty({ type: Number })
  completed!: number;

  @ApiProperty({ type: Number })
  skipped!: number;

  @ApiProperty({ type: Number })
  missed!: number;

  @ApiProperty({ type: Number })
  pending!: number;

  @ApiProperty({
    type: Number,
    description:
      'Month-level completionRate = sum(completed) / sum(total) * 100 over the month days (0 when the month has no occurrences).',
  })
  completionRate!: number;
}

export class CalendarReportDto {
  @ApiProperty({
    type: [CalendarReportDayDto],
    description:
      'One row per patient-local day that has at least one occurrence, sorted by date ascending.',
  })
  days!: CalendarReportDayDto[];

  @ApiProperty({ type: CalendarReportTotalsDto })
  totals!: CalendarReportTotalsDto;
}

export class CalendarMonthResponseDto {
  @ApiProperty({ example: '2027-01', description: 'Echo of the request month.' })
  month!: string;

  @ApiProperty({
    example: 'Asia/Tehran',
    description:
      "Subject patient timezone (patients.timezone; 'Asia/Tehran' when empty). All dates are patient-local ISO Gregorian dates.",
  })
  timezone!: string;

  @ApiProperty({
    type: [String],
    format: 'date',
    description:
      'Patient-local dates within the month where the stored medication_inventory.depletion_estimated_at falls, ascending and unique. Returned as stored (no recompute at read time).',
  })
  refill_runout_days!: string[];

  @ApiProperty({
    type: Object,
    additionalProperties: { type: 'boolean' },
    description:
      'One entry per date in refill_runout_days; true when any inventory row contributing that date has refill_in_progress = true.',
  })
  refill_in_progress!: Record<string, boolean>;

  @ApiProperty({ type: CalendarStreakDto })
  streak_days!: CalendarStreakDto;

  @ApiProperty({
    type: [String],
    format: 'date',
    description:
      'Patient-local dates within the month with at least one actor-visible booking whose slot start falls in the month, ascending and unique. Computed by this endpoint (GET /booking/mine is not changed).',
  })
  appointment_days!: string[];

  @ApiProperty({ type: CalendarReportDto })
  report!: CalendarReportDto;
}

/** Runtime shape returned by `CalendarMonthService.getMonthForActor`. */
export interface CalendarDayRow {
  date: string;
  total: number;
  completed: number;
  skipped: number;
  missed: number;
  pending: number;
  completionRate: number;
}

export interface CalendarMonthResult {
  month: string;
  timezone: string;
  refill_runout_days: string[];
  refill_in_progress: Record<string, boolean>;
  streak_days: { currentStreak: number; longestStreak: number };
  appointment_days: string[];
  report: { days: CalendarDayRow[]; totals: CalendarReportTotalsDto };
}
