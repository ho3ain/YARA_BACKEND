import { IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Body of `POST /auth/logout` — B-FIX.
 *
 * Logout is an IDEMPOTENT revocation: its goal state ("this refresh token
 * must no longer grant access") already holds for a missing, stale or
 * already-revoked token. The field is therefore OPTIONAL and the service
 * resolves every variant to 200 — a double-tapped logout or a retry after a
 * dropped response must never surface a 400/401 to the user. (The previous
 * contract reused RefreshTokenDto with a REQUIRED token, which made every
 * empty-body logout a guaranteed 400.)
 */
export class LogoutDto {
  @ApiProperty({
    description:
      'The refresh token to revoke. Optional — omitting it (or revoking an unknown token) resolves to «Already logged out» with 200.',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    required: false,
  })
  @IsOptional()
  @IsString()
  refresh_token?: string;
}
