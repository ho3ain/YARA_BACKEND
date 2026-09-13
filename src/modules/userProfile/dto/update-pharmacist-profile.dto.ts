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

  @ApiProperty({
    description: 'Linked pharmacy ID (UUID). Set to null to unlink.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  pharmacy_id?: string | null;
}
