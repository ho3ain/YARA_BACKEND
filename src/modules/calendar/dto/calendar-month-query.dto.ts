import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsUUID, Matches } from 'class-validator';

/**
 * Query contract for `GET /calendar/month` (contract `API-002` §3.1).
 *
 * `month` is REQUIRED and validated here and again in the service (the
 * service is also callable directly in tests). `patient_id` follows the
 * exact optional-subject pattern of `ReminderPerformanceQueryDto`
 * (`reminder-performance-query.dto.ts` : 9–22).
 */
export class CalendarMonthQueryDto {
  @ApiProperty({
    description:
      'Month to render, format YYYY-MM. Interpreted in the subject patient timezone.',
    example: '2027-01',
    required: true,
  })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'month must use strict YYYY-MM format',
  })
  month!: string;

  @ApiProperty({
    description:
      'Optional explicit patient ID for caregiver-managed calendars. If omitted, the actor must be a self-patient.',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @Transform(({ value }) =>
    !value || value === 'undefined' || value === ':value' || value === 'null'
      ? undefined
      : value,
  )
  @IsUUID()
  patient_id?: string;
}
