import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateJourneyDto {
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) slug!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) name!: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @ApiPropertyOptional({ maxLength: 16, default: 'fa' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;
}

export class CreateJourneyStepDto {
  @ApiProperty({
    minimum: 0,
    maximum: 365,
    description: 'day offset from enrolment: 1, 3, 7, 14, 30 ...',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  day_offset!: number;

  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) title!: string;

  @ApiProperty({
    enum: [
      'ARTICLE',
      'ACTION',
      'PRODUCT',
      'TREATMENT',
      'REMINDER',
      'HEALTH_RECORD',
    ],
  })
  @IsIn([
    'ARTICLE',
    'ACTION',
    'PRODUCT',
    'TREATMENT',
    'REMINDER',
    'HEALTH_RECORD',
  ])
  kind!:
    | 'ARTICLE'
    | 'ACTION'
    | 'PRODUCT'
    | 'TREATMENT'
    | 'REMINDER'
    | 'HEALTH_RECORD';

  @ApiPropertyOptional({ minimum: 0, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sort_order?: number;

  @ApiPropertyOptional() @IsOptional() @IsUUID('4') article_id?: string;
  @ApiPropertyOptional({
    description: 'exactly one of article_id or target is set',
  })
  @IsOptional()
  @IsObject()
  target?: Record<string, unknown>;
}

export class CompleteJourneyStepDto {
  @ApiProperty() @IsUUID('4') enrollment_id!: string;
  @ApiProperty() @IsUUID('4') step_id!: string;
}
