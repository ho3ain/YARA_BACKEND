import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/**
 * ListPrescriptionTemplatesQueryDto — the template picker's server-side
 * search (§14, §48): the browser never holds the pharmacist's whole template
 * list to filter locally.
 *
 * `include_archived` is false by default so archived templates stay out of
 * normal selection (§40); the management page can ask for them explicitly.
 */
export class ListPrescriptionTemplatesQueryDto {
  @ApiProperty({
    description: 'Case-insensitive substring match on the template name',
    example: 'cold',
    required: false,
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiProperty({
    description: 'Include archived templates (management view only)',
    required: false,
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  include_archived?: boolean = false;

  @ApiProperty({
    description: 'Page size (1-100)',
    required: false,
    default: 50,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}
