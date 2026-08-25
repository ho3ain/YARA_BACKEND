import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

export class UpdatePatientProfileDto {
  @ApiProperty({
    description: 'Patient first name',
    example: 'John',
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100)
  first_name: string;

  @ApiProperty({
    description: 'Patient last name',
    example: 'Doe',
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100)
  last_name: string;

  @ApiProperty({
    description: 'Date of birth (ISO-8601 date)',
    example: '1990-05-15',
    required: false,
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  date_of_birth?: string;

  @ApiProperty({
    description: 'Gender',
    example: 'male',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  gender?: string;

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
    description: 'Preferred language (ISO 639-1)',
    example: 'fa',
    required: false,
    minLength: 2,
    maxLength: 10,
  })
  @IsOptional()
  @IsString()
  @Length(2, 10)
  preferred_language?: string;

  @ApiProperty({
    description: 'IANA timezone identifier',
    example: 'Asia/Tehran',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @ApiProperty({
    description: 'Display nickname',
    example: 'Johnny',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  nickname?: string;

  @ApiProperty({
    description: 'Avatar color (hex code)',
    example: '#FF5733',
    required: false,
    maxLength: 20,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  avatar_color?: string;

  @ApiProperty({
    description: 'Avatar icon name',
    example: 'panda',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  avatar_icon?: string;
}
