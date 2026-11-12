import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  Min,
  Max,
} from 'class-validator';
import { AdherenceStatus } from '../enums/adherence-status.enum';

export class AdherenceQueryDto {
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
    description: 'Filter by adherence status',
    enum: AdherenceStatus,
    required: false,
  })
  @IsOptional()
  @IsEnum(AdherenceStatus)
  status?: AdherenceStatus;

  @ApiProperty({
    description: 'Page number (1-based)',
    example: 1,
    required: false,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({
    description: 'Page size (1-100)',
    example: 30,
    required: false,
    default: 30,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 30;
}
