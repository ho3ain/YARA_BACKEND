import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ConsentPurpose } from '../consent-purpose.enum';
import { ConsentSource } from '../consent-source.enum';

export class ConsentChangeDto {
  @ApiProperty({ enum: ConsentPurpose })
  @IsEnum(ConsentPurpose)
  purpose!: ConsentPurpose;

  @ApiProperty()
  @IsBoolean()
  granted!: boolean;

  /**
   * The text version the user was shown. Required: a decision taken about an
   * old text must not be recorded as consent to the new one.
   */
  @ApiProperty({ example: 'v1.1' })
  @IsString()
  // Non-empty is part of what makes this field mean something: an empty or blank
  // version would be stored as a decision about no text at all, which is exactly the
  // thing the field exists to prevent. Enforced here rather than trusted from the UI.
  @IsNotEmpty()
  @MaxLength(32)
  policy_version!: string;
}

export class UpdateConsentsDto {
  @ApiProperty({ type: [ConsentChangeDto], maxItems: 4 })
  @IsArray()
  @ArrayMaxSize(4)
  @ArrayUnique((item: ConsentChangeDto) => item.purpose)
  @ValidateNested({ each: true })
  @Type(() => ConsentChangeDto)
  changes!: ConsentChangeDto[];

  @ApiPropertyOptional({ enum: ConsentSource, default: ConsentSource.SETTINGS })
  @IsOptional()
  @IsIn([ConsentSource.SETTINGS, ConsentSource.ONBOARDING])
  source?: ConsentSource;
}
