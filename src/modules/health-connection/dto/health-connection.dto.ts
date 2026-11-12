import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  HealthConnectorStatus,
  HealthProvider,
  SUPPORTED_DATA_TYPES,
} from '../health-provider.enum';

const IANA_ZONE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$/;

/** PATCH /health/connector — the device reports what it can actually see. */
export class UpdateHealthConnectorDto {
  @ApiProperty({ enum: HealthProvider })
  @IsIn(Object.values(HealthProvider))
  provider!: HealthProvider;

  @ApiProperty({ enum: HealthConnectorStatus })
  @IsIn(Object.values(HealthConnectorStatus))
  status!: HealthConnectorStatus;

  @ApiPropertyOptional({ isArray: true, enum: SUPPORTED_DATA_TYPES })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsIn(SUPPORTED_DATA_TYPES, { each: true })
  requested_types?: string[];

  @ApiPropertyOptional({ isArray: true, enum: SUPPORTED_DATA_TYPES })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsIn(SUPPORTED_DATA_TYPES, { each: true })
  granted_types?: string[];

  @ApiPropertyOptional({ example: 'Asia/Tehran' })
  @IsOptional()
  @Matches(IANA_ZONE, { message: 'device_timezone must be an IANA zone id' })
  @MaxLength(64)
  device_timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn([
    'SDK_NOT_INSTALLED',
    'PERMISSION_DENIED',
    'USER_REVOKED',
    'SYNC_FAILED',
    'BUILD_TOO_OLD',
  ])
  error_code?: string;
}

export class HealthObservationInputDto {
  @ApiProperty({ enum: SUPPORTED_DATA_TYPES })
  @IsIn(SUPPORTED_DATA_TYPES)
  data_type!: string;

  @ApiProperty({ example: '2026-09-05T07:20:00+03:30' })
  @IsISO8601()
  recorded_at!: string;

  @ApiProperty({ example: 'Asia/Tehran' })
  @Matches(IANA_ZONE)
  @MaxLength(64)
  source_timezone!: string;

  @ApiProperty({ description: 'Sample exactly as the OS store reported it.' })
  @IsObject()
  payload!: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'kcal' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  source_unit?: string;

  @ApiProperty({
    description: 'Id from Health Connect / HealthKit; dedupes retries.',
  })
  @IsString()
  @MaxLength(190)
  native_id!: string;
}

export class IngestHealthObservationsDto {
  @ApiProperty({ type: [HealthObservationInputDto], maxItems: 500 })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => HealthObservationInputDto)
  observations!: HealthObservationInputDto[];
}

export class HealthSyncWindowDto {
  @ApiPropertyOptional({
    description: 'Only samples after this instant are requested.',
  })
  @IsOptional()
  @IsISO8601()
  since?: string;

  /**
   * Which data the caller wants, e.g. `?types=weight&types=height`. Without it
   * every synced type comes back, which makes a weight-only screen pull the
   * whole record of the account.
   */
  @ApiPropertyOptional({ isArray: true, enum: SUPPORTED_DATA_TYPES })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsIn(SUPPORTED_DATA_TYPES, { each: true })
  types?: string[];

  @ApiPropertyOptional({ minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsInt({ always: true })
  limit?: number;
}
