import { IsOptional, IsString, Length, Matches } from 'class-validator';

/**
 * LookupConnectionRequestDto — request body for GET /connection-requests/lookup.
 *
 * The receiver (Caregiver) provides either:
 *   - code: 6-digit numeric (typed manually)
 *   - qr_ref: opaque base64url string (from QR scan)
 *
 * Both fields are optional, but at least one MUST be present (validated
 * at the service layer).
 */
export class LookupConnectionRequestDto {
  @IsOptional()
  @IsString()
  @Length(6, 6, { message: 'code must be exactly 6 characters' })
  @Matches(/^[0-9]{6}$/, { message: 'code must be 6 numeric digits' })
  code?: string;

  @IsOptional()
  @IsString()
  @Length(8, 64, { message: 'qr_ref must be 8-64 characters' })
  qr_ref?: string;
}
