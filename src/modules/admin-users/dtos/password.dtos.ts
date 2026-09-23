import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { Match } from '../../../common/validation/match.decorator';

/**
 * Shared password shape. The service re-checks the same rules so a bypassed
 * pipe cannot store a weaker digest. Confirmation is request-only — it is
 * never persisted and never audited.
 */
export class NewPasswordFieldsDto {
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_REQUIRED' })
  @IsString()
  @MinLength(8, { message: 'AUTH.PASSWORD_MIN_LENGTH' })
  @Matches(/[A-Z]/, { message: 'AUTH.PASSWORD_UPPERCASE_REQUIRED' })
  @Matches(/[a-z]/, { message: 'AUTH.PASSWORD_LOWERCASE_REQUIRED' })
  @Matches(/[0-9]/, { message: 'AUTH.PASSWORD_DIGIT_REQUIRED' })
  @Matches(/[\W_]/, { message: 'AUTH.PASSWORD_SPECIAL_REQUIRED' })
  password: string;

  @ApiProperty({ format: 'password' })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_CONFIRM_REQUIRED' })
  @IsString()
  @Match('password', { message: 'AUTH.PASSWORD_CONFIRM_MISMATCH' })
  password_confirmation: string;
}

export class ChangePasswordDto extends NewPasswordFieldsDto {
  @ApiProperty({ format: 'password' })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_REQUIRED' })
  @IsString()
  @MaxLength(200)
  current_password: string;
}

export class CompletePasswordResetDto extends NewPasswordFieldsDto {
  @ApiProperty({
    description:
      'Single-use reset token from the email. The server stores only its SHA-256.',
  })
  @IsNotEmpty({ message: 'AUTH.RESET_TOKEN_REQUIRED' })
  @IsString()
  @MaxLength(200)
  token: string;
}
