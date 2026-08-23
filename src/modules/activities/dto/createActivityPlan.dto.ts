import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';

export class CreateActivityPlanDto {
  @IsOptional() @IsUUID() patient_id?: string;
  /** @deprecated */ @IsOptional() @IsUUID() profile_id?: string;
  @IsOptional() @IsUUID() template_id?: string;
  @IsOptional() @IsString() custom_name?: string;
  @IsEnum(ActivityFrequencyType) frequency_type: ActivityFrequencyType;
  @IsOptional() @IsObject() frequency_config?: Record<string, unknown>;
}
