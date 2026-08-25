import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, IsDateString, MaxLength } from 'class-validator';

export class UpdateRoutineDto {
  @ApiProperty({
    description: 'New routine title',
    example: 'Evening Routine',
    required: false,
    maxLength: 150,
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  title?: string;

  @ApiProperty({
    description: 'New routine description',
    example: 'Updated description',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({
    description: 'New routine start date (ISO-8601 date string)',
    example: '2026-02-01',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;

  @ApiProperty({
    description: 'New routine end date (ISO-8601 date string)',
    example: '2026-05-01',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  end_date?: string;
}
