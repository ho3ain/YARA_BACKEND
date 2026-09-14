import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MinLength,
  Matches,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({
    description: 'User email address (unique)',
    example: 'patient@example.com',
    format: 'email',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'User phone number (E.164 format recommended)',
    example: '+989123456789',
    pattern: '^\\+[1-9]\\d{1,14}$',
  })
  @IsNotEmpty({ message: 'AUTH.PHONE_REQUIRED' })
  @IsString()
  phone_number: string;

  @ApiProperty({
    description:
      'User password. Must be at least 8 characters and contain at least one uppercase letter, one lowercase letter, one digit, and one special character.',
    example: 'P@ssw0rd!',
    format: 'password',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_REQUIRED' })
  @IsString()
  @MinLength(8, { message: 'AUTH.PASSWORD_MIN_LENGTH' })
  @Matches(/[A-Z]/, { message: 'AUTH.PASSWORD_UPPERCASE_REQUIRED' })
  @Matches(/[a-z]/, { message: 'AUTH.PASSWORD_LOWERCASE_REQUIRED' })
  @Matches(/[0-9]/, { message: 'AUTH.PASSWORD_DIGIT_REQUIRED' })
  @Matches(/[\W_]/, { message: 'AUTH.PASSWORD_SPECIAL_REQUIRED' })
  password: string;
}
