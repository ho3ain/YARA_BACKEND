import { IsOptional, IsBoolean, IsObject } from 'class-validator';

export class UpdateSymptomPlanDto {

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsObject()
  frequency_config?: any;

}
