import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsNumber, Min, Max, IsUUID } from 'class-validator';
import { Type } from 'class-transformer';

export class DetectRefillDto {
  @ApiProperty({
    description:
      'Threshold percentage of remaining medication to trigger refill detection',
    example: 20,
    required: false,
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  thresholdPercentage?: number = 20;

  @ApiProperty({
    description: 'Threshold absolute count to trigger refill detection',
    example: 5,
    required: false,
    default: 5,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  thresholdCount?: number = 5;

  @ApiProperty({
    description: 'Filter by specific patient',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patientId?: string;
}
