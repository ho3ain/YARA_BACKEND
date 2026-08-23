import { IsDateString, IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { AdherenceStatus } from '../enums/adherence-status.enum';

export class AdherenceQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsEnum(AdherenceStatus)
  status?: AdherenceStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number = 30;
}
