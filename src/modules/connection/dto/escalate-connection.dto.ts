import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class EscalateConnectionDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(150)
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  medication_title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  scheduled_time?: string;
}
