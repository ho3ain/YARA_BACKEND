import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class ReminderTodayQueryDto {
  @ApiProperty({
    description: 'Filter by patient ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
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

  @ApiProperty({
    description: 'Reference date (ISO-8601 date). Defaults to server today.',
    example: '2026-01-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  date?: string;
}

export class ReminderHistoryQueryDto extends ReminderTodayQueryDto {
  @ApiProperty({
    description: 'Start date (ISO-8601 date)',
    example: '2026-01-01',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiProperty({
    description: 'End date (ISO-8601 date)',
    example: '2026-12-31',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  to?: string;
}
