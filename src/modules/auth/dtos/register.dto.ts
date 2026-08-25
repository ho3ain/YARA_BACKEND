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
  @IsNotEmpty({ message: 'شماره تماس الزامی است' })
  @IsString()
  phone_number: string;

  @ApiProperty({
    description:
      'User password. Must be at least 8 characters and contain at least one uppercase letter, one lowercase letter, one digit, and one special character.',
    example: 'P@ssw0rd!',
    format: 'password',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'پسورد الزامی است' })
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل 8 کاراکتر باشد' })
  @Matches(/[A-Z]/, { message: 'رمز عبور باید حاوی یک حرف بزرگ باشد' })
  @Matches(/[a-z]/, { message: 'رمز عبور باید حاوی یک حرف کوچک باشد' })
  @Matches(/[0-9]/, { message: 'رمز عبور باید حاوی یک عدد باشد' })
  @Matches(/[\W_]/, { message: 'رمز عبور باید حاوی کاراکتر خاص باشد' })
  password: string;
}
