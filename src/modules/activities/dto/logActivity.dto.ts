import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';

export class LogActivityDto {
  @IsUUID() activity_plan_id: string;
  @IsOptional() @IsUUID() patient_id?: string;
  /** @deprecated */ @IsOptional() @IsUUID() profile_id?: string;
  @IsOptional() @IsUUID() reminder_occurrence_id?: string;
  @IsOptional() @IsNumber() value?: number;
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @IsEnum(ActivityLogStatus) status?: ActivityLogStatus;
}
