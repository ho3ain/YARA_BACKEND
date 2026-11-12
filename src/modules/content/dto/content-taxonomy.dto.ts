import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateTopicDto {
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) slug!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') parent_id?: string;
}

export class UpdateTopicDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') parent_id?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  enabled?: boolean;
}

export class CreateTagDto {
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) slug!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;
}

export class CreateGoalDto {
  @ApiProperty({
    maxLength: 48,
    description: 'UPPER_SNAKE code the rule DSL and analytics speak',
  })
  @IsString()
  @MaxLength(48)
  code!: string;

  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class CreateStageDto {
  @ApiProperty({ maxLength: 48 }) @IsString() @MaxLength(48) code!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sequence?: number;
}
