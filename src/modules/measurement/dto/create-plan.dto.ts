import {
  IsUUID,
  IsEnum,
  IsOptional,
  IsArray,
  IsInt,
  Min,
  IsBoolean,
  IsString,
} from 'class-validator';

import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';

export class CreateMeasurementPlanDto {
  @IsUUID()
  recipient_id: string;

  @IsUUID()
  measurement_definition_id: string;

  @IsEnum(MeasurementFrequencyType)
  frequency_type: MeasurementFrequencyType;

  @IsOptional()
  @IsInt()
  @Min(1)
  every_x_days?: number;

  @IsOptional()
  @IsArray()
  week_days?: number[];

  @IsOptional()
  @IsArray()
  times_of_day?: string[];

  @IsString()
  selected_unit_code: string;

  @IsOptional()
  target_config?: any;

  @IsOptional()
  @IsBoolean()
  reminder_enabled?: boolean;
}
