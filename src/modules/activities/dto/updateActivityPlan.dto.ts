import { IsBoolean, IsEnum, IsObject, IsOptional } from 'class-validator';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class UpdateActivityPlanDto {
  @IsOptional()
  @IsEnum(ActivityFrequencyType)
  frequency_type?: ActivityFrequencyType;
  @IsOptional() @IsObject() frequency_config?: Record<string, unknown>;
  @IsOptional() @IsBoolean() active?: boolean;
}
