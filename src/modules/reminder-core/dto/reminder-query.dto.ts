import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class ReminderTodayQueryDto {
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @IsOptional()
  @IsDateString()
  date?: string;
}

export class ReminderHistoryQueryDto extends ReminderTodayQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
