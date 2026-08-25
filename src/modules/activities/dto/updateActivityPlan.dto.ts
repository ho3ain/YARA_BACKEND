import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsObject, IsOptional } from 'class-validator';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class UpdateActivityPlanDto {
  @ApiProperty({
    description: 'New frequency type',
    enum: ActivityFrequencyType,
    required: false,
  })
  @IsOptional()
  @IsEnum(ActivityFrequencyType)
  frequency_type?: ActivityFrequencyType;

  @ApiProperty({
    description: 'New frequency configuration',
    required: false,
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  frequency_config?: Record<string, unknown>;

  @ApiProperty({
    description: 'Whether the plan is active',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
