import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';

export class CreateMeasurementPlanDto {
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated Legacy MeasurementRecipient ID. */
  @IsOptional()
  @IsUUID()
  recipient_id?: string;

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
  @IsString({ each: true })
  times_of_day?: string[];

  @IsString()
  selected_unit_code: string;

  @IsOptional()
  @IsObject()
  target_config?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  reminder_enabled?: boolean;
}
