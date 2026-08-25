import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsUUID,
  IsObject,
  IsInt,
  IsString,
  Min,
  Max,
  MaxLength,
} from 'class-validator';

import { RoutineItemType } from '../enums/routine-item-type.enum';
import { ScheduleType } from '../enums/schedule-type.enum';

export class CreateItemDto {
  @ApiProperty({
    description: 'Type of routine item',
    enum: RoutineItemType,
    example: RoutineItemType.MEDICATION,
  })
  @IsEnum(RoutineItemType)
  item_type: RoutineItemType;

  @ApiProperty({
    description:
      'Reference ID to the related entity (e.g. PatientMedication id, Activity id). Required for some item types.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  reference_id?: string;

  @ApiProperty({
    description: 'How the schedule is defined',
    enum: ScheduleType,
    example: ScheduleType.FIXED_TIME,
  })
  @IsEnum(ScheduleType)
  schedule_type: ScheduleType;

  @ApiProperty({
    description:
      'Schedule configuration object. Structure depends on schedule_type (e.g. { hour: 8, minute: 0 } for FIXED_TIME, { every_hours: 4 } for INTERVAL).',
    example: { hour: 8, minute: 0 },
    type: 'object',
    additionalProperties: true,
  })
  @IsObject()
  schedule_config: Record<string, any>;

  @ApiProperty({
    description: 'Duration of the item in minutes (used for INTERVAL/RELATIVE)',
    example: 15,
    required: false,
    minimum: 1,
    maximum: 1440,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  duration_minutes?: number;

  @ApiProperty({
    description: 'Optional instructions for the patient',
    example: 'Take with food',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instructions?: string;

  @ApiProperty({
    description:
      'Order index within the block (unique per block). Optional; auto-assigned if omitted.',
    example: 0,
    required: false,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  order_index?: number;
}
