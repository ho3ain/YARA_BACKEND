import {
  IsEnum,
  IsOptional,
  IsUUID,
  IsObject,
  IsInt,
  IsString,
} from 'class-validator';

import { RoutineItemType } from '../enums/routine-item-type.enum';
import { ScheduleType } from '../enums/schedule-type.enum';

export class CreateItemDto {
  @IsEnum(RoutineItemType)
  item_type: RoutineItemType;

  @IsOptional()
  @IsUUID()
  reference_id?: string;

  @IsEnum(ScheduleType)
  schedule_type: ScheduleType;

  @IsObject()
  schedule_config: Record<string, any>;

  @IsOptional()
  @IsInt()
  duration_minutes?: number;

  @IsOptional()
  @IsString()
  instructions?: string;

  @IsOptional()
  @IsInt()
  order_index?: number;
}
