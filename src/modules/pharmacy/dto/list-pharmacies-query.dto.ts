import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';

export class ListPharmaciesQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  is_active?: boolean;

  @IsOptional()
  page?: number; // pagination در کنترلر هم می‌تونیم استاندارد کنیم

  @IsOptional()
  limit?: number;
}
