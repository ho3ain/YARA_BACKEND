import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  ConnectionTargetType,
  ConnectionType,
  V1_ENABLED_CONNECTION_TYPES,
} from '../enums/connection-type.enum';

/**
 * CreateConnectionRequestDto — request body for POST /connection-requests.
 *
 * Note: V1.0.0 only allows connection_type = CAREGIVER.
 *       The target_type is fixed to PATIENT in V1.
 */
export class CreateConnectionRequestDto {
  @IsIn(V1_ENABLED_CONNECTION_TYPES, {
    message: `connection_type must be one of: ${V1_ENABLED_CONNECTION_TYPES.join(', ')}`,
  })
  connection_type!: ConnectionType;

  @IsEnum(ConnectionTargetType, {
    message: `target_type must be one of: ${Object.values(ConnectionTargetType).join(', ')}`,
  })
  target_type!: ConnectionTargetType;

  @IsArray()
  @ArrayMinSize(1, { message: 'At least one permission is required' })
  @IsString({ each: true })
  requested_permissions!: string[];

  /**
   * Optional relationship validity in days (1..365). When present, the
   * Connection created on acceptance gets `expires_at = accepted_at +
   * duration_days`; when absent the relationship does not expire.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  duration_days?: number;
}
