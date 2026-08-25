import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class UpdateCaregiverProfileDto {
  @ApiProperty({
    description: 'Caregiver first name',
    example: 'Jane',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  first_name?: string;

  @ApiProperty({
    description: 'Caregiver last name',
    example: 'Doe',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  last_name?: string;

  @ApiProperty({
    description: 'Relationship to the patient (e.g. "Mother", "Spouse", "Doctor")',
    example: 'Spouse',
    required: false,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  relationship_to_patient?: string;

  @ApiProperty({
    description: 'Profile picture URL',
    example: 'https://cdn.example.com/avatars/jane.png',
    required: false,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  profile_picture_url?: string;
}
