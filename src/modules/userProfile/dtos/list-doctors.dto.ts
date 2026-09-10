import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DOCTOR_VERIFICATION_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
] as const;

/** OPS-034 — query params for GET /admin/doctors (1-based pagination). */
export class ListDoctorsQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    description:
      'Bounded search over doctor first/last name (max 64 chars; %/_ escaped)',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  q?: string;

  @ApiPropertyOptional({ enum: DOCTOR_VERIFICATION_STATUSES })
  @IsOptional()
  @IsIn(DOCTOR_VERIFICATION_STATUSES)
  verification_status?: (typeof DOCTOR_VERIFICATION_STATUSES)[number];
}
