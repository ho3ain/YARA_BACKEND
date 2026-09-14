import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    description: 'User email address (login identifier)',
    example: 'patient@example.com',
    format: 'email',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'User password (minimum 8 characters)',
    example: 'P@ssw0rd!',
    format: 'password',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_REQUIRED' })
  @IsString()
  @MinLength(8, { message: 'AUTH.PASSWORD_MIN_LENGTH' })
  password: string;
}
