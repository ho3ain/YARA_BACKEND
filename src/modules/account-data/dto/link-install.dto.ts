import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

/**
 * POST /auth/device/link — attach an installation to the account that just
 * registered.
 *
 * The JWT proves *which account*; the installation secret proves *which
 * installation*. A principal UUID is not a credential: it is printed in the
 * export history response and is guessable enough to enumerate, so a caller
 * that only holds an account token must never be able to adopt an install it
 * does not control. The secret therefore travels in the body (default) or in
 * the `X-Install-Secret` header for clients that already hold it in that shim.
 */
export class LinkInstallDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  principal_id!: string;

  @ApiPropertyOptional({
    description:
      'The installation secret generated at first launch (32 random bytes as hex). Required unless the X-Install-Secret header carries it.',
    example: '3f7a…64 hex chars…',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[0-9a-f]{64}$/, { message: 'install_secret must be 32 hex bytes' })
  install_secret?: string;
}
