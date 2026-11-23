import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class ReminderPerformanceQueryDto {
  @ApiProperty({
    description: 'Patient ID to get performance for',
    format: 'uuid',
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) =>
    !value || value === 'undefined' || value === ':value' || value === 'null'
      ? undefined
      : value,
  )
  @IsUUID()
  patient_id?: string;

  @ApiProperty({ description: 'Start date (ISO-8601)', required: false })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiProperty({ description: 'End date (ISO-8601)', required: false })
  @IsOptional()
  @IsDateString()
  to?: string;
}
