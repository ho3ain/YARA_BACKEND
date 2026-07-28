import { IsUUID, IsString, IsOptional, IsDateString } from 'class-validator';

export class CreateRoutineDto {
  @IsUUID()
  recipient_id: string;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsDateString()
  start_date?: string;

  @IsOptional()
  @IsDateString()
  end_date?: string;

  @IsOptional()
  @IsString()
  timezone?: string;
}
