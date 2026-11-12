import { ApiProperty } from '@nestjs/swagger';
import {
  IsISO8601,
  IsOptional,
  IsString,
  IsIn,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';

export class IntakeLogQueryDto {
  @ApiProperty({
    description: 'Filter by intake status',
    enum: ['TAKEN', 'SKIPPED', 'LATE', 'SNOOZED', 'MISSED'],
    example: 'TAKEN',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(['TAKEN', 'SKIPPED', 'LATE', 'SNOOZED', 'MISSED'])
  status?: string;

  @ApiProperty({
    description: 'Start date (ISO-8601)',
    example: '2026-01-01',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiProperty({
    description: 'End date (ISO-8601)',
    example: '2026-12-31',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiProperty({
    description: 'Page size (1-100)',
    example: 20,
    required: false,
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiProperty({
    description: 'Offset (0-based)',
    example: 0,
    required: false,
    default: 0,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
