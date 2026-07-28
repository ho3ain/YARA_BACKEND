import { IsArray, IsInt, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateMedicationPlanDto {
  @IsUUID()
  patient_medication_id: string;

  // date ها در SQL از نوع DATE هستند => در API string (yyyy-mm-dd)
  @IsOptional()
  @IsString()
  start_date?: string;

  @IsOptional()
  @IsString()
  end_date?: string;

  @IsString()
  plan_type: string; // 'daily' | 'weekly' | 'specific_days' | 'as_needed'

  @IsOptional()
  @IsInt()
  frequency_count?: number;

  @IsOptional()
  @IsString()
  frequency_unit?: string; // 'day'|'week'|'month'

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specific_days?: string[]; // ['Mon','Wed']

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  time_of_day?: string[]; // ['08:00:00']

  @IsOptional()
  @IsString()
  condition?: string; // 'before_meal' ...

  @IsOptional()
  @IsString()
  quantity_per_dose?: string;
}
