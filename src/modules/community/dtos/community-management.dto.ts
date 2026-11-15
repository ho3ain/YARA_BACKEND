import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  MaxLength,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CommunityAccessMode } from '../constants/community.constants';

export class CommunityRuleDto {
  @IsString()
  @IsNotEmpty()
  id!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description!: string;
}

export class CreateCommunityDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @IsString()
  @IsOptional()
  @MaxLength(180)
  slug?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  category?: string;

  @IsString()
  @IsOptional()
  @MaxLength(10)
  language?: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  timezone?: string;

  @IsEnum(CommunityAccessMode)
  @IsOptional()
  access_mode?: CommunityAccessMode;

  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CommunityRuleDto)
  rules?: CommunityRuleDto[];

  @IsString()
  @IsOptional()
  avatar_key?: string;

  @IsString()
  @IsOptional()
  cover_key?: string;
}

export class UpdateCommunityDto {
  @IsString()
  @IsOptional()
  @MaxLength(150)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  category?: string;

  @IsEnum(CommunityAccessMode)
  @IsOptional()
  access_mode?: CommunityAccessMode;

  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CommunityRuleDto)
  rules?: CommunityRuleDto[];

  @IsString()
  @IsOptional()
  avatar_key?: string;

  @IsString()
  @IsOptional()
  cover_key?: string;
}

export class ReviewCommunityDto {
  @IsEnum(['APPROVE', 'REJECT'])
  @IsNotEmpty()
  decision!: 'APPROVE' | 'REJECT';

  @IsString()
  @IsOptional()
  reason?: string;
}

export class SuspendCommunityDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
