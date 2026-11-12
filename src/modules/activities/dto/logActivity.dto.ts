import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';

export class LogActivityDto {
  @ApiProperty({
    description: 'ActivityPlan ID this log belongs to',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  activity_plan_id: string;

  @ApiProperty({
    description:
      'Patient ID (canonical). If omitted, resolved from actor (self).',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated */
  @ApiProperty({
    description: 'Legacy profile_id (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @ApiProperty({
    description: 'Optional ReminderOccurrence reference (for adherence)',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  reminder_occurrence_id?: string;

  @ApiProperty({
    description: 'Logged value (e.g. minutes walked, reps done)',
    example: 30,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  value?: number;

  @ApiProperty({
    description: 'Unit of the value (e.g. "minutes", "reps", "km")',
    example: 'minutes',
    required: false,
  })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiProperty({
    description: 'Status of the log entry',
    enum: ActivityLogStatus,
    required: false,
  })
  @IsOptional()
  @IsEnum(ActivityLogStatus)
  status?: ActivityLogStatus;
}
