import { IsOptional, IsNumber, Min, Max, IsUUID } from 'class-validator';
import { Type } from 'class-transformer';

export class DetectRefillDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  thresholdPercentage?: number = 20;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  thresholdCount?: number = 5;

  @IsOptional()
  @IsUUID()
  patientId?: string;
}
