import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SymptomLogItemInput {
  @ApiProperty({
    description: 'Symptom definition ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  symptom_id: string;

  @ApiProperty({
    description: 'Severity on a 0-10 scale (canonical per SYM-003)',
    example: 5,
    minimum: 0,
    maximum: 10,
  })
  @IsInt()
  @Min(0)
  @Max(10)
  severity: number;
}

export class CreateSymptomLogDto {
  @ApiProperty({
    description: 'SymptomPlan ID this log belongs to',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  plan_id: string;

  /** @deprecated legacy ambiguous field; accepted only when equal to resolved patient_id. */
  @ApiProperty({
    description: 'Legacy profile_id (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @ApiProperty({
    description: 'Mood score on a 0-10 scale',
    example: 7,
    required: false,
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  mood_score?: number;

  @ApiProperty({
    description: 'Optional free-text note about the log',
    example: 'Felt better after rest',
    required: false,
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @ApiProperty({
    description: 'List of symptoms and their severities',
    type: [SymptomLogItemInput],
    minItems: 1,
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SymptomLogItemInput)
  items: SymptomLogItemInput[];
}
