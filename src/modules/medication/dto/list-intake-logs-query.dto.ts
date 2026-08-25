import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

export class ListIntakeLogsQueryDto {
  @ApiProperty({
    description: 'Filter by patient ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @ApiProperty({
    description: 'Filter by intake status',
    enum: MedicationIntakeStatus,
    required: false,
  })
  @IsOptional()
  @IsEnum(MedicationIntakeStatus)
  status?: MedicationIntakeStatus;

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

  @ApiProperty({
    description: 'Page size (1-100, default 50)',
    example: 50,
    required: false,
    default: 50,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @ApiProperty({
    description: 'Page offset (0-based)',
    example: '0',
    required: false,
    default: '0',
  })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
