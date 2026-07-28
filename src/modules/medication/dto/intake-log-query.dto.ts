import { IsISO8601, IsOptional, IsString } from 'class-validator';

export class IntakeLogQueryDto {
  @IsOptional()
  @IsString()
  status?: string; // taken/skipped/late/snoozed

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  offset?: string;
}
