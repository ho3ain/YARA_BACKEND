import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { UserRole } from '../../auth/enums/user-role.enum';
import { SETTABLE_USER_STATUSES } from './staff-user.dtos';

/**
 * OPS-031 — query contract of `GET /admin/users`.
 *
 * Pagination is the ONE backend convention (1-based `page` + `limit`, the
 * `connection-query.dto.ts` convention); no second convention is introduced.
 * Date range follows the OPS-030 contract: ISO-8601 timestamps, INCLUSIVE on
 * both ends. `q` is a bounded identification search over email/phone
 * (max 64 chars, wildcards escaped server-side).
 */
export class ListUsersQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    description:
      'Bounded search over email, phone, account name, and profile name (max 64 chars; %/_ escaped)',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  q?: string;

  @ApiPropertyOptional({
    enum: ['created_at', 'email', 'last_login', 'role', 'status'],
    default: 'created_at',
  })
  @IsOptional()
  @IsIn(['created_at', 'email', 'last_login', 'role', 'status'])
  sort?: 'created_at' | 'email' | 'last_login' | 'role' | 'status';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  @ApiPropertyOptional({ enum: Object.values(UserRole) })
  @IsOptional()
  @IsIn(Object.values(UserRole))
  role?: UserRole;

  @ApiPropertyOptional({ enum: SETTABLE_USER_STATUSES })
  @IsOptional()
  @IsIn(SETTABLE_USER_STATUSES as unknown as string[])
  status?: string;

  @ApiPropertyOptional({ description: 'created_at >= created_from (inclusive, ISO-8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'created_from must be an ISO-8601 timestamp' })
  created_from?: string;

  @ApiPropertyOptional({ description: 'created_at <= created_to (inclusive, ISO-8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'created_to must be an ISO-8601 timestamp' })
  created_to?: string;
}

/** Path param of the OPS-032 detail surface (declared here, used there). */
export class UserIdParamDto {
  @IsUUID()
  user_id!: string;
}
