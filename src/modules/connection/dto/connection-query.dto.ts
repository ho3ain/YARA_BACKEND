import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';

/**
 * ConnectionQueryDto — query params for GET /connections.
 *
 * Standard pagination (page + limit, 1-based).
 */
export class ConnectionQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsEnum(ConnectionType, {
    message: `type must be one of: ${Object.values(ConnectionType).join(', ')}`,
  })
  type?: ConnectionType;

  @IsOptional()
  @IsEnum(ConnectionStatus, {
    message: `status must be one of: ${Object.values(ConnectionStatus).join(', ')}`,
  })
  status?: ConnectionStatus;
}
