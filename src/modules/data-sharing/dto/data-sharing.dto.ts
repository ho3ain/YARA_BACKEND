import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import {
  DATA_SHARING_PURPOSES,
  DATA_SHARING_TYPES,
  type DataSharingPurpose,
  type DataSharingType,
} from '../../intake/intake.constants';

export class CreateDataAccessRequestDto {
  @ApiProperty({ enum: DATA_SHARING_TYPES, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(DATA_SHARING_TYPES, { each: true })
  requested_data_types: DataSharingType[];

  @ApiProperty({ enum: DATA_SHARING_PURPOSES })
  @IsIn(DATA_SHARING_PURPOSES)
  purpose_code: DataSharingPurpose;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  purpose_description: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  time_range_from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  time_range_to?: string;

  @ApiProperty({ minimum: 1, maximum: 720 })
  @IsInt()
  @Min(1)
  @Max(720)
  requested_duration_hours: number;
}

export class DecideDataAccessRequestDto {
  @ApiProperty({ enum: ['APPROVE', 'PARTIALLY_APPROVED', 'REJECT'] })
  @IsIn(['APPROVE', 'PARTIALLY_APPROVED', 'REJECT'])
  decision: 'APPROVE' | 'PARTIALLY_APPROVED' | 'REJECT';

  @ApiPropertyOptional({ enum: DATA_SHARING_TYPES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(DATA_SHARING_TYPES, { each: true })
  approved_data_types?: DataSharingType[];

  @ApiPropertyOptional({ minimum: 1, maximum: 720 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  approved_duration_hours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RevokeDataSharingGrantDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
