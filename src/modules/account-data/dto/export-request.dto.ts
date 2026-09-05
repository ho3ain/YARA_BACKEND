import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

/**
 * POST /account/export/csv body.
 *
 * `email` is required rather than inferred from the account, for the same reason
 * the Progress PDF export requires it: an export of medical data must go to the
 * inbox the user is looking at, never to a stored address that may be stale.
 */
export class RequestCsvExportDto {
  @ApiProperty({ example: 'patient@example.com', maxLength: 254 })
  @MaxLength(254, { message: 'email must be at most 254 characters' })
  @IsEmail({}, { message: 'Invalid email address' })
  email!: string;
}
