import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class UpdatePharmacistProfileDto {
  @ApiProperty({
    description: 'Pharmacist first name',
    example: 'Ali',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  first_name?: string;

  @ApiProperty({
    description: 'Pharmacist last name',
    example: 'Rezaei',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  last_name?: string;

  @ApiProperty({
    description: 'Pharmacist license number',
    example: 'PH-98765',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  license_number?: string;

  @ApiProperty({
    description: 'Profile picture URL',
    required: false,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  profile_picture_url?: string;

  // SECURITY (PHR Phase-3): `pharmacy_id` was REMOVED from this DTO.
  // user_profiles.pharmacists.pharmacy_id is the deprecated PHA-002 legacy
  // column, and PharmacistContextService still reads it as a last-resort
  // tier-3 fallback. Accepting it on a self-service PATCH let any pharmacist
  // point their own profile at an arbitrary pharmacy and self-grant access —
  // a privilege-escalation write path. The legacy column is backfill-only;
  // no supported caller wrote it through this endpoint (panel included).
}
