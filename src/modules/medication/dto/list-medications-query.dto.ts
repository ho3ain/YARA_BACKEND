import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Transform } from 'class-transformer';

export class ListMedicationsQueryDto {
  @ApiProperty({
    description: 'Search query (matches name, generic_name, brand_name)',
    example: 'metformin',
    required: false,
  })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiProperty({
    description: 'Filter by brand name',
    example: 'Glucophage',
    required: false,
  })
  @IsOptional()
  @IsString()
  brand?: string;

  @ApiProperty({
    description: 'Filter by dosage form',
    example: 'tablet',
    required: false,
  })
  @IsOptional()
  @IsString()
  dosageForm?: string;

  @ApiProperty({
    description: 'Page size (1-100, default 20)',
    example: 20,
    required: false,
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiProperty({
    description: 'Page offset (0-based, default 0)',
    example: 0,
    required: false,
    default: 0,
    minimum: 0,
  })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(0)
  offset?: number = 0;

  @ApiProperty({
    description: 'Field to order by',
    enum: ['name', 'brand_name', 'dosage_form', 'strength', 'created_at', 'updated_at'],
    example: 'name',
    required: false,
    default: 'name',
  })
  @IsOptional()
  @IsIn([
    'name',
    'brand_name',
    'dosage_form',
    'strength',
    'created_at',
    'updated_at',
  ])
  orderBy?:
    | 'name'
    | 'brand_name'
    | 'dosage_form'
    | 'strength'
    | 'created_at'
    | 'updated_at' = 'name';

  @ApiProperty({
    description: 'Order direction',
    enum: ['ASC', 'DESC'],
    example: 'ASC',
    required: false,
    default: 'ASC',
  })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  orderDir?: 'ASC' | 'DESC' = 'ASC';
}
